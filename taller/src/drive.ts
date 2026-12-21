import { crearCarpeta, leerConfig, guardarConfig, moverDrive, subirArchivo, tokenGoogle } from "./google.ts";
import type { Env } from "./types.ts";

/**
 * Copia a Google Drive lo que todavía no está ahí:
 *   Tu Moto Taller · Clientes / <2026-12 · Diciembre> / <Cliente · moto · #N> / fotos, videos y PDFs
 * Se llama después de cada cambio y también por el cron (para reintentar lo que falle).
 * Va por partes (pocos archivos por vuelta) para no pasar los límites de Cloudflare.
 */
export async function sincronizarDrive(env: Env, maxArchivos = 6): Promise<{ carpetas: number; archivos: number; pendientes: number }> {
  const res = { carpetas: 0, archivos: 0, pendientes: 0 };
  if (!(await tokenGoogle(env).catch(() => null))) return res;
  // Candado: si otra sincronización está corriendo (botón, cron o subida), esta no hace nada, para no subir dos veces lo mismo.
  const ahora = Date.now();
  const toma = await env.DB.prepare(
    `INSERT INTO config (clave, valor) VALUES ('drive_candado', ?1)
     ON CONFLICT(clave) DO UPDATE SET valor = ?1 WHERE CAST(config.valor AS INTEGER) < ?2`,
  ).bind(String(ahora), ahora - 5 * 60_000).run();
  if (!toma.meta.changes) return res;
  try {
    return await sincronizar(env, maxArchivos, res);
  } finally {
    await env.DB.prepare("DELETE FROM config WHERE clave = 'drive_candado' AND valor = ?").bind(String(ahora)).run();
  }
}

async function sincronizar(env: Env, maxArchivos: number, res: { carpetas: number; archivos: number; pendientes: number }) {

  let raiz = await leerConfig<string>(env, "drive_raiz");
  if (!raiz) {
    raiz = await crearCarpeta(env, "Tu Moto Taller · Clientes");
    await guardarConfig(env, "drive_raiz", raiz);
    res.carpetas++;
  }

  // Reacomodo: las carpetas de servicio que estaban dentro de la carpeta de cada cliente pasan a su carpeta del mes.
  await reacomodarPorMes(env, raiz, res);

  // Archivos pendientes (fotos/videos y PDFs).
  const { results: pendientes } = await env.DB.prepare(
    `SELECT 'foto' AS clase, f.id, f.servicio_id, f.r2_key, f.tipo, f.creado, NULL AS nombre FROM fotos f WHERE f.drive_file_id IS NULL
     UNION ALL
     SELECT 'doc', d.id, d.servicio_id, d.r2_key, 'application/pdf', d.creado, d.nombre FROM documentos d WHERE d.drive_file_id IS NULL
     ORDER BY creado LIMIT ?`,
  ).bind(maxArchivos).all<{ clase: "foto" | "doc"; id: number; servicio_id: number; r2_key: string; tipo: string; creado: string; nombre: string | null }>();

  for (const a of pendientes) {
    try {
      const carpeta = await carpetaServicio(env, a.servicio_id);
      if (!carpeta) continue;
      const obj = await env.ARCHIVOS.get(a.r2_key);
      if (!obj) continue;
      const ext = a.r2_key.split(".").pop() ?? "bin";
      const nombre = a.nombre ?? `${a.tipo.startsWith("video/") ? "video" : "foto"}-${a.creado.replace(/[: ]/g, "-")}-${a.id}.${ext}`;
      const idDrive = await subirArchivo(env, nombre, carpeta, a.tipo, obj.size, obj.body);
      await env.DB.prepare(`UPDATE ${a.clase === "foto" ? "fotos" : "documentos"} SET drive_file_id = ? WHERE id = ?`).bind(idDrive, a.id).run();
      res.archivos++;
    } catch (e) {
      console.error("Drive:", e);
    }
  }
  const p = await env.DB.prepare("SELECT (SELECT COUNT(*) FROM fotos WHERE drive_file_id IS NULL) + (SELECT COUNT(*) FROM documentos WHERE drive_file_id IS NULL) AS n").first<{ n: number }>();
  res.pendientes = p?.n ?? 0;
  return res;
}

const MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];

type ServicioDrive = { id: number; drive_folder_id: string | null; entrada: string | null; creado: string; cliente: string; marca: string | null; modelo: string | null };

const SQL_SERVICIO = `SELECT s.id, s.drive_folder_id, s.entrada, s.creado, cl.nombre AS cliente, m.marca, m.modelo
  FROM servicios s JOIN clientes cl ON cl.id = s.cliente_id JOIN motos m ON m.id = s.moto_id`;

/** "2026-12 · Diciembre": el número va primero para que Drive las ordene solas. */
async function carpetaMes(env: Env, raiz: string, fecha: string, res: { carpetas: number }): Promise<string> {
  const mes = fecha.slice(0, 7);
  const clave = `drive_mes_${mes}`;
  const guardada = await leerConfig<string>(env, clave);
  if (guardada) return guardada;
  const id = await crearCarpeta(env, `${mes} · ${MESES[Number(mes.slice(5, 7)) - 1] ?? ""}`, raiz);
  await guardarConfig(env, clave, id);
  res.carpetas++;
  return id;
}

/** Nombre de la carpeta del servicio: empieza con el cliente para que dentro del mes queden por nombre. */
export function nombreCarpetaServicio(s: Pick<ServicioDrive, "id" | "cliente" | "marca" | "modelo">): string {
  const moto = [s.marca, s.modelo].filter(Boolean).join(" ");
  return [s.cliente.trim() || "Sin nombre", moto, `#${s.id}`].filter(Boolean).join(" · ").replace(/[\\/]/g, "-");
}

async function carpetaServicio(env: Env, servicioId: number): Promise<string | null> {
  const s = await env.DB.prepare(`${SQL_SERVICIO} WHERE s.id = ?`).bind(servicioId).first<ServicioDrive>();
  if (!s) return null;
  if (s.drive_folder_id) return s.drive_folder_id;
  const raiz = await leerConfig<string>(env, "drive_raiz");
  if (!raiz) return null;
  const mes = await carpetaMes(env, raiz, s.entrada ?? s.creado, { carpetas: 0 });
  const id = await crearCarpeta(env, nombreCarpetaServicio(s), mes);
  await env.DB.prepare("UPDATE servicios SET drive_folder_id = ?, drive_por_mes = 1 WHERE id = ?").bind(id, s.id).run();
  return id;
}

/**
 * Pasa poco a poco las carpetas viejas (Cliente / Servicio) a la estructura por mes.
 * Las carpetas de cliente que quedan vacías se juntan en "Carpetas anteriores por cliente" (no se borran).
 */
async function reacomodarPorMes(env: Env, raiz: string, res: { carpetas: number }) {
  const { results } = await env.DB.prepare(`${SQL_SERVICIO} WHERE s.drive_folder_id IS NOT NULL AND s.drive_por_mes = 0 ORDER BY s.id LIMIT 8`).all<ServicioDrive>();
  for (const s of results) {
    try {
      const mes = await carpetaMes(env, raiz, s.entrada ?? s.creado, res);
      await moverDrive(env, s.drive_folder_id!, mes, nombreCarpetaServicio(s));
      await env.DB.prepare("UPDATE servicios SET drive_por_mes = 1 WHERE id = ?").bind(s.id).run();
    } catch (e) {
      console.error("Drive reacomodo:", e);
      // Si la carpeta ya no existe en Drive, se crea una nueva en la siguiente vuelta y se vuelven a subir sus archivos.
      if (String(e).includes("404")) {
        await env.DB.batch([
          env.DB.prepare("UPDATE servicios SET drive_folder_id = NULL, drive_por_mes = 1 WHERE id = ?").bind(s.id),
          env.DB.prepare("UPDATE fotos SET drive_file_id = NULL WHERE servicio_id = ?").bind(s.id),
          env.DB.prepare("UPDATE documentos SET drive_file_id = NULL WHERE servicio_id = ?").bind(s.id),
        ]);
      }
    }
  }
  if (results.length) return;
  // Ya no quedan servicios por mover: las carpetas de cliente viejas se juntan en una sola carpeta.
  const { results: viejas } = await env.DB.prepare("SELECT id, drive_folder_id FROM clientes WHERE drive_folder_id IS NOT NULL LIMIT 20")
    .all<{ id: number; drive_folder_id: string }>();
  if (!viejas.length) return;
  let archivo = await leerConfig<string>(env, "drive_anteriores");
  if (!archivo) {
    archivo = await crearCarpeta(env, "Carpetas anteriores por cliente (ya vacías)", raiz);
    await guardarConfig(env, "drive_anteriores", archivo);
    res.carpetas++;
  }
  for (const cl of viejas) {
    try {
      await moverDrive(env, cl.drive_folder_id, archivo);
    } catch (e) {
      console.error("Drive carpeta cliente:", e);
    }
    await env.DB.prepare("UPDATE clientes SET drive_folder_id = NULL WHERE id = ?").bind(cl.id).run();
  }
}

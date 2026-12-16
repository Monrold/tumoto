import { crearCarpeta, leerConfig, guardarConfig, subirArchivo, tokenGoogle } from "./google.ts";
import type { Env } from "./types.ts";

/**
 * Copia a Google Drive lo que todavía no está ahí:
 *   Tu Moto Taller · Clientes / <Cliente · teléfono> / <Servicio #N · moto · fecha> / fotos, videos y PDFs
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

  // Carpeta de cada cliente nuevo.
  const { results: clientes } = await env.DB.prepare("SELECT id, nombre, telefono FROM clientes WHERE drive_folder_id IS NULL ORDER BY id LIMIT 10")
    .all<{ id: number; nombre: string; telefono: string | null }>();
  for (const cl of clientes) {
    const id = await crearCarpeta(env, [cl.nombre, cl.telefono].filter(Boolean).join(" · "), raiz);
    await env.DB.prepare("UPDATE clientes SET drive_folder_id = ? WHERE id = ?").bind(id, cl.id).run();
    res.carpetas++;
  }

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

async function carpetaServicio(env: Env, servicioId: number): Promise<string | null> {
  const s = await env.DB.prepare(
    `SELECT s.id, s.drive_folder_id, s.entrada, s.creado, cl.id AS cliente_id, cl.drive_folder_id AS carpeta_cliente, m.marca, m.modelo
     FROM servicios s JOIN clientes cl ON cl.id = s.cliente_id JOIN motos m ON m.id = s.moto_id WHERE s.id = ?`,
  ).bind(servicioId).first<{ id: number; drive_folder_id: string | null; entrada: string | null; creado: string; cliente_id: number; carpeta_cliente: string | null; marca: string | null; modelo: string | null }>();
  if (!s) return null;
  if (s.drive_folder_id) return s.drive_folder_id;
  if (!s.carpeta_cliente) return null; // se crea en la siguiente vuelta
  const fecha = (s.entrada ?? s.creado).slice(0, 10);
  const id = await crearCarpeta(env, `Servicio #${s.id} · ${[s.marca, s.modelo].filter(Boolean).join(" ") || "moto"} · ${fecha}`, s.carpeta_cliente);
  await env.DB.prepare("UPDATE servicios SET drive_folder_id = ? WHERE id = ?").bind(id, s.id).run();
  return id;
}

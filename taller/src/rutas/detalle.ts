import { fecha } from "../html.ts";
import type { Env } from "../types.ts";
import { hojaDeServicio } from "../pdf.ts";
import { sincronizarDrive } from "../drive.ts";
import { papeleraDrive } from "../google.ts";
import { lista, refacciones } from "../formato.ts";
import { conMensaje, formulario, noEncontrado, prohibido, redirigir, registrar, type Ctx } from "../util.ts";
import { nombreMoto } from "./clientes.ts";

const TIPOS_FOTO: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "image/heif": "heif" };
const TIPOS_VIDEO: Record<string, string> = { "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm", "video/3gpp": "3gp" };
const MAX_FOTO = 15 * 1024 * 1024;
/** Cloudflare acepta envíos de hasta 100 MB; dejamos margen para el resto del formulario. */
export const MAX_VIDEO = 95 * 1024 * 1024;
const MAX_FOTOS_POR_ENVIO = 20;

export const esVideo = (tipo: string | null | undefined) => !!tipo && tipo.startsWith("video/");

/** Guarda fotos y videos de un servicio en R2. Devuelve cuántos se guardaron y cuáles se rechazaron. */
export type Etapa = "recepcion" | "servicio";
export const ETAPAS: Record<Etapa, string> = { recepcion: "cómo llegó la moto", servicio: "el servicio realizado" };

export async function guardarArchivos(c: Ctx, s: { id: number; cliente_id: number }, archivos: File[], nota: string | null, etapa: Etapa) {
  let fotos = 0, videos = 0;
  const rechazadas: string[] = [];
  for (const a of archivos) {
    const video = a.type in TIPOS_VIDEO;
    const ext = TIPOS_FOTO[a.type] ?? TIPOS_VIDEO[a.type];
    if (!ext || a.size > (video ? MAX_VIDEO : MAX_FOTO)) {
      rechazadas.push(a.name);
      continue;
    }
    const key = `servicios/${s.id}/${crypto.randomUUID()}.${ext}`;
    await c.env.ARCHIVOS.put(key, a.stream(), { httpMetadata: { contentType: a.type } });
    await c.env.DB.prepare("INSERT INTO fotos (servicio_id, usuario_id, r2_key, tipo, tamano, nota, etapa) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(s.id, c.usuario.id, key, a.type, a.size, nota, etapa)
      .run();
    if (video) videos++;
    else fotos++;
  }
  if (fotos || videos) {
    await c.env.DB.prepare("UPDATE servicios SET actualizado = datetime('now') WHERE id = ?").bind(s.id).run();
    await registrar(c.env, c.usuario, `subió ${cuantos(fotos, videos)} de ${ETAPAS[etapa]}`, { servicio_id: s.id, cliente_id: s.cliente_id, detalle: nota });
    c.espera(sincronizarDrive(c.env, 3));
  }
  return { fotos, videos, rechazadas };
}

export function cuantos(fotos: number, videos: number): string {
  return [fotos ? `${fotos} foto${fotos === 1 ? "" : "s"}` : "", videos ? `${videos} video${videos === 1 ? "" : "s"}` : ""].filter(Boolean).join(" y ");
}

export const MSG_RECHAZADOS = (n: number) =>
  `No se pudieron subir ${n} archivo(s): fotos JPG, PNG, WebP o HEIC de hasta 15 MB, o videos MP4/MOV de hasta 95 MB (más o menos 1 minuto).`;

async function servicioBase(c: Ctx) {
  return c.env.DB.prepare("SELECT id, cliente_id FROM servicios WHERE id = ?").bind(Number(c.params.id)).first<{ id: number; cliente_id: number }>();
}

export async function agregarObservacion(c: Ctx): Promise<Response> {
  const s = await servicioBase(c);
  if (!s) return noEncontrado();
  const f = await formulario(c.req);
  const volver = `/servicios/${s.id}#observaciones`;
  if (!f.texto) return redirigir(conMensaje(volver, "Escribe la observación.", "err"));
  await c.env.DB.prepare("INSERT INTO observaciones (servicio_id, usuario_id, texto) VALUES (?, ?, ?)").bind(s.id, c.usuario.id, f.texto).run();
  await c.env.DB.prepare("UPDATE servicios SET actualizado = datetime('now') WHERE id = ?").bind(s.id).run();
  await registrar(c.env, c.usuario, "agregó una observación", { servicio_id: s.id, cliente_id: s.cliente_id, detalle: f.texto.slice(0, 120) });
  return redirigir(conMensaje(`/servicios/${s.id}`, "Observación guardada.") + "#observaciones");
}

export async function borrarObservacion(c: Ctx): Promise<Response> {
  const o = await c.env.DB.prepare("SELECT o.id, o.usuario_id, o.servicio_id, s.cliente_id FROM observaciones o JOIN servicios s ON s.id = o.servicio_id WHERE o.id = ?")
    .bind(Number(c.params.id)).first<{ id: number; usuario_id: number; servicio_id: number; cliente_id: number }>();
  if (!o) return noEncontrado();
  if (c.usuario.rol !== "admin" && c.usuario.id !== o.usuario_id) return prohibido();
  await c.env.DB.prepare("DELETE FROM observaciones WHERE id = ?").bind(o.id).run();
  await registrar(c.env, c.usuario, "borró una observación", { servicio_id: o.servicio_id, cliente_id: o.cliente_id });
  return redirigir(`/servicios/${o.servicio_id}#observaciones`);
}

export async function subirFotos(c: Ctx): Promise<Response> {
  const s = await servicioBase(c);
  if (!s) return noEncontrado();
  const fd = await c.req.formData();
  const nota = String(fd.get("nota") ?? "").trim() || null;
  const archivos = fd.getAll("fotos").filter((v): v is File => typeof v !== "string" && v.size > 0);
  const volver = `/servicios/${s.id}`;
  const ancla = fd.get("etapa") === "recepcion" ? "fotos-recepcion" : "fotos-servicio";
  const porFetch = c.req.headers.get("X-Requested-With") === "fetch";
  if (!archivos.length) return redirigir(conMensaje(volver, "Elige al menos una foto o video.", "err") + "#" + ancla);
  if (archivos.length > MAX_FOTOS_POR_ENVIO) return redirigir(conMensaje(volver, `Sube máximo ${MAX_FOTOS_POR_ENVIO} archivos a la vez.`, "err") + "#" + ancla);
  const etapa: Etapa = fd.get("etapa") === "recepcion" ? "recepcion" : "servicio";
  const r = await guardarArchivos(c, s, archivos, nota, etapa);
  // Si la subida viene por JavaScript (un archivo a la vez), contestamos el resultado.
  if (porFetch) return Response.json({ ok: r.rechazadas.length === 0, fotos: r.fotos, videos: r.videos });
  const msg = r.rechazadas.length
    ? conMensaje(volver, MSG_RECHAZADOS(r.rechazadas.length), "err")
    : conMensaje(volver, `Se guardaron ${cuantos(r.fotos, r.videos)}.`);
  return redirigir(msg + "#" + ancla);
}

export async function verFoto(c: Ctx): Promise<Response> {
  const f = await c.env.DB.prepare("SELECT r2_key, tipo FROM fotos WHERE id = ?").bind(Number(c.params.id)).first<{ r2_key: string; tipo: string }>();
  if (!f) return noEncontrado();
  return servirArchivo(c.env, c.req, f.r2_key, f.tipo);
}

/** Sirve un archivo de R2. Los videos necesitan "Range" para poder adelantarlos (y para que el iPhone los reproduzca). */
export async function servirArchivo(env: Env, req: Request, key: string, tipo: string): Promise<Response> {
  const pideRango = req.headers.has("Range");
  const obj = await env.ARCHIVOS.get(key, pideRango ? { range: req.headers } : undefined);
  if (!obj) return noEncontrado();
  const headers = new Headers({
    "Content-Type": tipo, "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff", "Accept-Ranges": "bytes",
  });
  const rango = obj.range as { offset?: number; length?: number } | undefined;
  if (pideRango && rango && "body" in obj) {
    const inicio = rango.offset ?? 0;
    const largo = rango.length ?? obj.size - inicio;
    headers.set("Content-Range", `bytes ${inicio}-${inicio + largo - 1}/${obj.size}`);
    headers.set("Content-Length", String(largo));
    return new Response(obj.body, { status: 206, headers });
  }
  headers.set("Content-Length", String(obj.size));
  return new Response("body" in obj ? obj.body : null, { headers });
}

export async function borrarFoto(c: Ctx): Promise<Response> {
  const f = await c.env.DB.prepare("SELECT f.id, f.r2_key, f.drive_file_id, f.usuario_id, f.servicio_id, f.etapa, s.cliente_id FROM fotos f JOIN servicios s ON s.id = f.servicio_id WHERE f.id = ?")
    .bind(Number(c.params.id)).first<{ id: number; r2_key: string; drive_file_id: string | null; usuario_id: number; servicio_id: number; etapa: string; cliente_id: number }>();
  if (!f) return noEncontrado();
  if (c.usuario.rol !== "admin" && c.usuario.id !== f.usuario_id) return prohibido();
  await c.env.ARCHIVOS.delete(f.r2_key);
  await c.env.DB.prepare("DELETE FROM fotos WHERE id = ?").bind(f.id).run();
  if (f.drive_file_id) c.espera(papeleraDrive(c.env, f.drive_file_id));
  await registrar(c.env, c.usuario, "borró una foto o video", { servicio_id: f.servicio_id, cliente_id: f.cliente_id });
  return redirigir(`/servicios/${f.servicio_id}#fotos-${f.etapa === "recepcion" ? "recepcion" : "servicio"}`);
}

export async function generarHoja(c: Ctx): Promise<Response> {
  const f = await formulario(c.req);
  const docId = await crearHoja(c, Number(c.params.id), f.fotos === "1");
  if (!docId) return noEncontrado();
  return redirigir(`/documentos/${docId}`);
}

/** Genera la hoja de servicio con lo guardado (y las firmas, si ya hay) y deja solo la más reciente. */
async function crearHoja(c: Ctx, id: number, conFotos: boolean): Promise<number | null> {
  const s = await c.env.DB.prepare(
    `SELECT s.*, cl.nombre AS cliente, cl.telefono, cl.telefono2, cl.email, cl.direccion, m.marca, m.modelo, m.anio, m.placas, m.color, m.niv, u.nombre AS mecanico
     FROM servicios s JOIN clientes cl ON cl.id = s.cliente_id JOIN motos m ON m.id = s.moto_id
     LEFT JOIN usuarios u ON u.id = s.mecanico_id WHERE s.id = ?`,
  ).bind(id).first<Record<string, string | null> & { id: number; cliente_id: number }>();
  if (!s) return null;
  const firma = async (key: string | null) => {
    const o = key ? await c.env.ARCHIVOS.get(key) : null;
    return o ? await o.arrayBuffer() : null;
  };
  const [firmaCliente, firmaEncargado] = await Promise.all([firma(s.firma_cliente), firma(s.firma_encargado)]);
  const [obs, fotos] = await Promise.all([
    c.env.DB.prepare("SELECT o.texto, o.creado, u.nombre AS quien FROM observaciones o LEFT JOIN usuarios u ON u.id = o.usuario_id WHERE o.servicio_id = ? ORDER BY o.id")
      .bind(id).all<{ texto: string; creado: string; quien: string | null }>(),
    conFotos
      ? c.env.DB.prepare("SELECT r2_key, tipo FROM fotos WHERE servicio_id = ? AND tipo IN ('image/jpeg','image/png') ORDER BY id DESC LIMIT 6").bind(id).all<{ r2_key: string; tipo: string }>()
      : Promise.resolve({ results: [] as { r2_key: string; tipo: string }[] }),
  ]);
  const bytesFotos = [];
  for (const ft of fotos.results) {
    const obj = await c.env.ARCHIVOS.get(ft.r2_key);
    if (obj) bytesFotos.push({ bytes: await obj.arrayBuffer(), tipo: ft.tipo });
  }
  const fechaCorta = (v: string | null) =>
    v ? new Date(v.replace(" ", "T") + "Z").toLocaleDateString("es-MX", { timeZone: "America/Mexico_City", day: "2-digit", month: "2-digit", year: "numeric" }) : "";
  const pdf = await hojaDeServicio({
    folio: s.id,
    fecha: s.entrada ? s.entrada.slice(0, 10).split("-").reverse().join("/") : fechaCorta(s.creado),
    tipos: lista(s.tipo),
    cliente: s.cliente ?? "",
    email: s.email,
    direccion: s.direccion,
    telefono: s.telefono,
    telefono2: s.telefono2,
    moto: [nombreMoto(s as never), s.color].filter(Boolean).join(" · "),
    funcionamiento: lista(s.funcionamiento),
    gasolina: s.gasolina,
    estetica: s.estetica,
    motivo: s.motivo ?? "",
    trabajo: s.trabajo_realizado,
    km: s.km,
    mecanico: s.mecanico,
    presupuesto: s.presupuesto,
    total: s.total,
    refacciones: refacciones(s.refacciones_json, s.refacciones),
    repuve: {
      estatus: s.repuve_estatus,
      placas: s.placas,
      niv: s.niv,
      fecha: s.repuve_fecha ? s.repuve_fecha.split("-").reverse().join("/") : null,
      folio: s.repuve_folio,
    },
    observaciones: obs.results.map((o) => ({ fecha: fecha(o.creado), quien: o.quien ?? "-", texto: o.texto })),
    fotos: bytesFotos,
    firmas: { cliente: firmaCliente, encargado: firmaEncargado },
    generadoPor: c.usuario.nombre,
    generado: fecha(new Date().toISOString()),
  });
  const hoy = new Date().toISOString().slice(0, 10);
  const nombre = `Hoja de servicio ${s.id} - ${s.cliente} - ${hoy}.pdf`.replace(/[\\/:*?"<>|]/g, "");
  const key = `servicios/${id}/hoja-${crypto.randomUUID()}.pdf`;
  await c.env.ARCHIVOS.put(key, pdf, { httpMetadata: { contentType: "application/pdf" } });
  const r = await c.env.DB.prepare("INSERT INTO documentos (servicio_id, usuario_id, tipo, nombre, r2_key) VALUES (?, ?, 'hoja_servicio', ?, ?)")
    .bind(id, c.usuario.id, nombre, key).run();
  // Solo queda la hoja más reciente: las anteriores se borran de la app y se mandan a la papelera de Drive.
  const { results: viejas } = await c.env.DB.prepare("SELECT id, r2_key, drive_file_id FROM documentos WHERE servicio_id = ? AND tipo = 'hoja_servicio' AND id <> ?")
    .bind(id, r.meta.last_row_id).all<{ id: number; r2_key: string; drive_file_id: string | null }>();
  for (const v of viejas) {
    await c.env.ARCHIVOS.delete(v.r2_key);
    await c.env.DB.prepare("DELETE FROM documentos WHERE id = ?").bind(v.id).run();
    if (v.drive_file_id) c.espera(papeleraDrive(c.env, v.drive_file_id));
  }
  await registrar(c.env, c.usuario, "generó la hoja de servicio (PDF)", { servicio_id: id, cliente_id: s.cliente_id });
  c.espera(sincronizarDrive(c.env));
  return Number(r.meta.last_row_id);
}

const FIRMAS = { cliente: "firma_cliente", encargado: "firma_encargado" } as const;

/** POST /servicios/:id/firma  {tipo: cliente|encargado, imagen: "data:image/png;base64,..."} → guarda la firma y rehace el PDF. */
export async function guardarFirma(c: Ctx): Promise<Response> {
  const id = Number(c.params.id);
  const s = await c.env.DB.prepare("SELECT id, cliente_id, firma_cliente, firma_encargado FROM servicios WHERE id = ?")
    .bind(id).first<{ id: number; cliente_id: number; firma_cliente: string | null; firma_encargado: string | null }>();
  if (!s) return noEncontrado();
  const d = (await c.req.json().catch(() => ({}))) as { tipo?: string; imagen?: string };
  const tipo = d.tipo === "encargado" ? "encargado" : d.tipo === "cliente" ? "cliente" : null;
  const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(d.imagen ?? "");
  if (!tipo || !m || m[2].length > 900_000) return Response.json({ ok: false, error: "Firma no válida." }, { status: 400 });
  const bytes = Uint8Array.from(atob(m[2]), (ch) => ch.charCodeAt(0));
  const ext = m[1] === "jpeg" ? "jpg" : "png";
  const key = `servicios/${id}/firma-${tipo}-${crypto.randomUUID()}.${ext}`;
  await c.env.ARCHIVOS.put(key, bytes, { httpMetadata: { contentType: `image/${m[1]}` } });
  const columna = FIRMAS[tipo];
  await c.env.DB.prepare(`UPDATE servicios SET ${columna} = ? WHERE id = ?`).bind(key, id).run();
  const anterior = tipo === "cliente" ? s.firma_cliente : s.firma_encargado;
  if (anterior) await c.env.ARCHIVOS.delete(anterior);
  await registrar(c.env, c.usuario, `firmó la hoja de servicio (${tipo === "cliente" ? "cliente" : "encargado"})`, { servicio_id: id, cliente_id: s.cliente_id });
  const doc = await crearHoja(c, id, true);
  return Response.json({ ok: true, documento: doc });
}

/** GET /servicios/:id/firma/cliente|encargado → la imagen de la firma. */
export async function verFirma(c: Ctx, tipo: keyof typeof FIRMAS): Promise<Response> {
  const s = await c.env.DB.prepare(`SELECT ${FIRMAS[tipo]} AS r2_key FROM servicios WHERE id = ?`).bind(Number(c.params.id)).first<{ r2_key: string | null }>();
  if (!s?.r2_key) return noEncontrado();
  return servirArchivo(c.env, c.req, s.r2_key, s.r2_key.endsWith(".jpg") ? "image/jpeg" : "image/png");
}

export async function verDocumento(c: Ctx): Promise<Response> {
  const d = await c.env.DB.prepare("SELECT nombre, r2_key FROM documentos WHERE id = ?").bind(Number(c.params.id)).first<{ nombre: string; r2_key: string }>();
  if (!d) return noEncontrado();
  const obj = await c.env.ARCHIVOS.get(d.r2_key);
  if (!obj) return noEncontrado();
  const descargar = c.url.searchParams.get("descargar") === "1";
  return new Response(obj.body, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${descargar ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(d.nombre)}`,
      "Cache-Control": "private, max-age=3600",
    },
  });
}

import type { Env, Usuario } from "./types.ts";

export function redirigir(url: string, headers: Record<string, string> = {}): Response {
  return new Response(null, { status: 303, headers: { Location: url, ...headers } });
}

export function noEncontrado(): Response {
  return new Response("No encontrado", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

export function prohibido(): Response {
  return new Response("No tienes permiso para esto", { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

export async function formulario(req: Request): Promise<Record<string, string>> {
  return campos(await req.formData());
}

/** Solo los campos de texto de un formulario (sin archivos). */
export function campos(fd: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of fd.entries()) if (typeof v === "string") out[k] = v.trim();
  return out;
}

/** Valor opcional: cadena vacía -> null */
export const opc = (v: string | undefined) => (v && v.length ? v : null);

export function conMensaje(url: string, msg: string, tipo: "ok" | "err" = "ok"): string {
  const u = new URL(url, "http://x");
  u.searchParams.set(tipo, msg);
  return u.pathname + u.search;
}

export async function registrar(
  env: Env,
  usuario: Usuario | null,
  accion: string,
  datos: { servicio_id?: number | null; cliente_id?: number | null; detalle?: string | null } = {},
): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO bitacora (usuario_id, accion, servicio_id, cliente_id, detalle) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(usuario?.id ?? null, accion, datos.servicio_id ?? null, datos.cliente_id ?? null, datos.detalle ?? null)
    .run();
}

export interface Ctx {
  env: Env;
  req: Request;
  url: URL;
  usuario: Usuario;
  params: Record<string, string>;
  /** Trabajo que sigue después de contestar (p. ej. mandar avisos al celular). */
  espera: (p: Promise<unknown>) => void;
}

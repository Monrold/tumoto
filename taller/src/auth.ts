import type { Env, Usuario } from "./types.ts";

const ITERACIONES = 100_000; // máximo que permite PBKDF2 en Workers
const DIAS_SESION = 30;
export const COOKIE = "taller_sesion";

const enc = new TextEncoder();

function aHex(buf: ArrayBuffer | Uint8Array): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function deHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function aleatorioHex(bytes = 32): string {
  return aHex(crypto.getRandomValues(new Uint8Array(bytes)));
}

async function derivar(password: string, salt: Uint8Array): Promise<string> {
  const clave = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERACIONES },
    clave,
    256,
  );
  return aHex(bits);
}

export async function hashPassword(password: string): Promise<{ hash: string; salt: string }> {
  const salt = aleatorioHex(16);
  return { hash: await derivar(password, deHex(salt)), salt };
}

export async function verificarPassword(password: string, hash: string, salt: string): Promise<boolean> {
  const calculado = await derivar(password, deHex(salt));
  if (calculado.length !== hash.length) return false;
  let dif = 0;
  for (let i = 0; i < hash.length; i++) dif |= calculado.charCodeAt(i) ^ hash.charCodeAt(i);
  return dif === 0;
}

async function sha256(txt: string): Promise<string> {
  return aHex(await crypto.subtle.digest("SHA-256", enc.encode(txt)));
}

export function validarPassword(p: string): string | null {
  if (p.length < 8) return "La contraseña debe tener al menos 8 caracteres.";
  return null;
}

export async function crearSesion(env: Env, usuarioId: number): Promise<string> {
  const token = aleatorioHex(32);
  const expira = new Date(Date.now() + DIAS_SESION * 864e5).toISOString();
  await env.DB.prepare("INSERT INTO sesiones (token_hash, usuario_id, expira) VALUES (?, ?, ?)")
    .bind(await sha256(token), usuarioId, expira)
    .run();
  return token;
}

export function cookieSesion(token: string): string {
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${DIAS_SESION * 86400}`;
}

export function cookieBorrar(): string {
  return `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

function leerCookie(req: Request, nombre: string): string | null {
  const h = req.headers.get("Cookie");
  if (!h) return null;
  for (const parte of h.split(";")) {
    const [k, ...v] = parte.trim().split("=");
    if (k === nombre) return v.join("=");
  }
  return null;
}

export async function usuarioDeSesion(env: Env, req: Request): Promise<Usuario | null> {
  const token = leerCookie(req, COOKIE);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const u = await env.DB.prepare(
    `SELECT u.id, u.nombre, u.usuario, u.rol, u.activo FROM sesiones s
     JOIN usuarios u ON u.id = s.usuario_id
     WHERE s.token_hash = ? AND s.expira > ? AND u.activo = 1`,
  )
    .bind(await sha256(token), new Date().toISOString())
    .first<Usuario>();
  return u ?? null;
}

export async function cerrarSesion(env: Env, req: Request): Promise<void> {
  const token = leerCookie(req, COOKIE);
  if (token) await env.DB.prepare("DELETE FROM sesiones WHERE token_hash = ?").bind(await sha256(token)).run();
}

export async function cerrarSesionesDe(env: Env, usuarioId: number): Promise<void> {
  await env.DB.prepare("DELETE FROM sesiones WHERE usuario_id = ?").bind(usuarioId).run();
}

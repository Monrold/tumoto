import type { Env } from "./types.ts";

/**
 * Conexión con la cuenta de Google del taller (Calendar y Drive).
 * El token de larga duración (refresh token) se guarda en la tabla config;
 * el ID y el secreto del cliente OAuth son secretos de Cloudflare.
 */

export const ALCANCES = [
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/drive.file",
  "openid",
  "email",
].join(" ");

export interface ConexionGoogle { refresh_token: string; correo: string | null; conectado: string; alcances?: string }

/** ¿La conexión permite mover citas? (las conexiones viejas solo podían leer el Calendar). */
export const puedeEditarCitas = (cx: ConexionGoogle | null) => !!cx?.alcances?.includes("auth/calendar.events");

export async function leerConfig<T>(env: Env, clave: string): Promise<T | null> {
  const f = await env.DB.prepare("SELECT valor FROM config WHERE clave = ?").bind(clave).first<{ valor: string }>();
  return f ? (JSON.parse(f.valor) as T) : null;
}

export async function guardarConfig(env: Env, clave: string, valor: unknown): Promise<void> {
  await env.DB.prepare("INSERT INTO config (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor")
    .bind(clave, JSON.stringify(valor)).run();
}

export const googleConfigurado = (env: Env) => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

export function urlAutorizacion(env: Env, origen: string, estado: string): string {
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  u.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID ?? "",
    redirect_uri: `${origen}/google/callback`,
    response_type: "code",
    scope: ALCANCES,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state: estado,
  }).toString();
  return u.toString();
}

export async function canjearCodigo(env: Env, origen: string, codigo: string): Promise<ConexionGoogle> {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: codigo, client_id: env.GOOGLE_CLIENT_ID ?? "", client_secret: env.GOOGLE_CLIENT_SECRET ?? "",
      redirect_uri: `${origen}/google/callback`, grant_type: "authorization_code",
    }),
  });
  const d = (await r.json()) as { refresh_token?: string; id_token?: string; scope?: string; error?: string; error_description?: string };
  if (!r.ok || !d.refresh_token) throw new Error(d.error_description || d.error || "Google no regresó el permiso de acceso.");
  let correo: string | null = null;
  try {
    correo = JSON.parse(atob((d.id_token ?? "").split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).email ?? null;
  } catch {
    /* sin correo, no pasa nada */
  }
  const conexion = { refresh_token: d.refresh_token, correo, conectado: new Date().toISOString(), alcances: d.scope ?? "" };
  await guardarConfig(env, "google", conexion);
  tokenCache = null;
  return conexion;
}

let tokenCache: { token: string; vence: number } | null = null;

/** Token de acceso vigente, o null si no hay conexión. */
export async function tokenGoogle(env: Env): Promise<string | null> {
  if (tokenCache && tokenCache.vence > Date.now() + 60_000) return tokenCache.token;
  if (!googleConfigurado(env)) return null;
  const c = await leerConfig<ConexionGoogle>(env, "google");
  if (!c) return null;
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID ?? "", client_secret: env.GOOGLE_CLIENT_SECRET ?? "",
      refresh_token: c.refresh_token, grant_type: "refresh_token",
    }),
  });
  const d = (await r.json()) as { access_token?: string; expires_in?: number; error?: string };
  if (!r.ok || !d.access_token) {
    // Permiso revocado: hay que volver a conectar.
    if (d.error === "invalid_grant") await env.DB.prepare("DELETE FROM config WHERE clave = 'google'").run();
    throw new Error(`Google: ${d.error ?? r.status}`);
  }
  tokenCache = { token: d.access_token, vence: Date.now() + (d.expires_in ?? 3600) * 1000 };
  return d.access_token;
}

async function api<T>(env: Env, url: string, init: RequestInit = {}): Promise<T> {
  const token = await tokenGoogle(env);
  if (!token) throw new Error("Google no está conectado.");
  const r = await fetch(url, { ...init, headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error(`Google ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return (await r.json()) as T;
}

// ---------- Calendar ----------

export interface Calendario { id: string; summary: string; primary?: boolean }
export interface Evento { id: string; summary?: string; description?: string; location?: string; start: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string } }

export async function calendarios(env: Env): Promise<Calendario[]> {
  const d = await api<{ items: Calendario[] }>(env, "https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=reader");
  return d.items ?? [];
}

/** Eventos de un día (AAAA-MM-DD, hora de México). */
export async function eventosDelDia(env: Env, dia: string): Promise<Evento[]> {
  const cal = (await leerConfig<string>(env, "calendario")) ?? "primary";
  const u = new URL(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(cal)}/events`);
  u.search = new URLSearchParams({
    timeMin: `${dia}T00:00:00-06:00`, timeMax: `${dia}T23:59:59-06:00`, singleEvents: "true", orderBy: "startTime",
    timeZone: "America/Mexico_City", maxResults: "100",
  }).toString();
  const d = await api<{ items: Evento[] }>(env, u.toString());
  return (d.items ?? []).filter((e) => e.summary || e.description);
}

async function calendarioActual(env: Env): Promise<string> {
  return encodeURIComponent((await leerConfig<string>(env, "calendario")) ?? "primary");
}

export async function eventoPorId(env: Env, id: string): Promise<Evento> {
  return api<Evento>(env, `https://www.googleapis.com/calendar/v3/calendars/${await calendarioActual(env)}/events/${encodeURIComponent(id)}?timeZone=America%2FMexico_City`);
}

/** Mueve una cita a otro día (y hora), conservando lo que dura. hora vacía = mismo horario. */
export async function moverEvento(env: Env, id: string, dia: string, hora: string): Promise<Evento> {
  const e = await eventoPorId(env, id);
  let cuerpo: Record<string, unknown>;
  if (e.start.date && !e.start.dateTime) {
    // Cita de todo el día
    const dias = e.end?.date ? Math.max(1, Math.round((Date.parse(e.end.date) - Date.parse(e.start.date)) / 86_400_000)) : 1;
    const fin = new Date(`${dia}T12:00:00Z`);
    fin.setUTCDate(fin.getUTCDate() + dias);
    cuerpo = { start: { date: dia }, end: { date: fin.toISOString().slice(0, 10) } };
  } else {
    const ini = Date.parse(e.start.dateTime!);
    const dur = e.end?.dateTime ? Date.parse(e.end.dateTime) - ini : 3_600_000;
    const hh = hora || e.start.dateTime!.slice(11, 16);
    const nuevoIni = Date.parse(`${dia}T${hh}:00-06:00`);
    const iso = (t: number) => new Date(t - 6 * 3_600_000).toISOString().slice(0, 19) + "-06:00";
    cuerpo = { start: { dateTime: iso(nuevoIni), timeZone: "America/Mexico_City" }, end: { dateTime: iso(nuevoIni + dur), timeZone: "America/Mexico_City" } };
  }
  return api<Evento>(env, `https://www.googleapis.com/calendar/v3/calendars/${await calendarioActual(env)}/events/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(cuerpo),
  });
}

// ---------- Drive ----------

const CARPETA = "application/vnd.google-apps.folder";

export async function crearCarpeta(env: Env, nombre: string, padre?: string): Promise<string> {
  const d = await api<{ id: string }>(env, "https://www.googleapis.com/drive/v3/files?fields=id", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: nombre, mimeType: CARPETA, ...(padre ? { parents: [padre] } : {}) }),
  });
  return d.id;
}

/** Sube un archivo (de cualquier tamaño) con subida reanudable. */
export async function subirArchivo(env: Env, nombre: string, padre: string, tipo: string, tamano: number, cuerpo: ReadableStream): Promise<string> {
  const token = await tokenGoogle(env);
  if (!token) throw new Error("Google no está conectado.");
  const inicio = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": tipo, "X-Upload-Content-Length": String(tamano) },
    body: JSON.stringify({ name: nombre, parents: [padre] }),
  });
  const destino = inicio.headers.get("Location");
  if (!inicio.ok || !destino) throw new Error(`Drive ${inicio.status}: ${(await inicio.text()).slice(0, 200)}`);
  const fls = new FixedLengthStream(tamano);
  const copia = cuerpo.pipeTo(fls.writable);
  const r = await fetch(destino, { method: "PUT", headers: { "Content-Type": tipo }, body: fls.readable });
  await copia;
  if (!r.ok) throw new Error(`Drive ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return ((await r.json()) as { id: string }).id;
}

/** Mueve un archivo o carpeta que creó la app a otra carpeta (y opcionalmente le cambia el nombre). */
export async function moverDrive(env: Env, id: string, nuevoPadre: string, nombre?: string): Promise<void> {
  const actual = await api<{ parents?: string[] }>(env, `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=parents`);
  const quitar = (actual.parents ?? []).filter((p) => p !== nuevoPadre).join(",");
  const q = new URLSearchParams({ addParents: nuevoPadre, fields: "id" });
  if (quitar) q.set("removeParents", quitar);
  await api(env, `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?${q}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(nombre ? { name: nombre } : {}),
  });
}

/** Manda a la papelera de Drive un archivo que creó la app (se puede recuperar 30 días). */
export async function papeleraDrive(env: Env, id: string): Promise<void> {
  await api(env, `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=id`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ trashed: true }),
  });
}

export const urlCarpeta = (id: string) => `https://drive.google.com/drive/folders/${id}`;

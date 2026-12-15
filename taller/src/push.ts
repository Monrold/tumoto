import type { Env } from "./types.ts";

/**
 * Notificaciones al celular con Web Push.
 *
 * Para no tener que cifrar el contenido, el aviso que se manda al celular va vacío:
 * el service worker (sw.js) recibe el "toque" y pide a /api/notificaciones lo pendiente
 * de ese usuario (con su sesión). Solo hace falta firmar con VAPID (ES256).
 * Las llaves VAPID se generan solas la primera vez y se guardan en la tabla config.
 */

const b64url = (b: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const textoB64url = (s: string) => b64url(new TextEncoder().encode(s));

interface Llaves { publica: string; privada: CryptoKey }
let cache: Llaves | null = null;

async function llaves(env: Env): Promise<Llaves> {
  if (cache) return cache;
  const fila = await env.DB.prepare("SELECT valor FROM config WHERE clave = 'vapid'").first<{ valor: string }>();
  let guardadas: { publica: string; jwk: JsonWebKey };
  if (fila) {
    guardadas = JSON.parse(fila.valor);
  } else {
    const par = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    guardadas = {
      publica: b64url((await crypto.subtle.exportKey("raw", par.publicKey)) as ArrayBuffer),
      jwk: (await crypto.subtle.exportKey("jwk", par.privateKey)) as JsonWebKey,
    };
    // Si otra petición se adelantó, nos quedamos con la suya.
    await env.DB.prepare("INSERT OR IGNORE INTO config (clave, valor) VALUES ('vapid', ?)").bind(JSON.stringify(guardadas)).run();
    const final = await env.DB.prepare("SELECT valor FROM config WHERE clave = 'vapid'").first<{ valor: string }>();
    guardadas = JSON.parse(final!.valor);
  }
  const privada = await crypto.subtle.importKey("jwk", guardadas.jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  cache = { publica: guardadas.publica, privada };
  return cache;
}

export async function llavePublica(env: Env): Promise<string> {
  return (await llaves(env)).publica;
}

async function jwtVapid(env: Env, endpoint: string, sujeto: string): Promise<string> {
  const { privada } = await llaves(env);
  const cabecera = textoB64url(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const datos = textoB64url(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: sujeto }));
  const firma = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privada, new TextEncoder().encode(`${cabecera}.${datos}`));
  return `${cabecera}.${datos}.${b64url(firma)}`;
}

/** Manda el "toque" a un celular. Devuelve false si la suscripción ya no existe. */
async function tocar(env: Env, endpoint: string, sujeto: string): Promise<boolean> {
  const { publica } = await llaves(env);
  const r = await fetch(endpoint, {
    method: "POST",
    headers: { Authorization: `vapid t=${await jwtVapid(env, endpoint, sujeto)}, k=${publica}`, TTL: "86400", Urgency: "high", "Content-Length": "0" },
  });
  return !(r.status === 404 || r.status === 410);
}

export interface Aviso { titulo: string; cuerpo?: string; url?: string }

/** Contacto que pide VAPID (una URL https o un mailto). Usamos el repo público, no un correo. */
const CONTACTO = "https://github.com/Monrold/tumoto";

/** Guarda el aviso para cada usuario y "toca" sus celulares. */
export async function notificar(env: Env, usuarios: number[], aviso: Aviso): Promise<void> {
  const ids = [...new Set(usuarios)].filter(Boolean);
  if (!ids.length) return;
  for (const id of ids) {
    await env.DB.prepare("INSERT INTO notificaciones (usuario_id, titulo, cuerpo, url) VALUES (?, ?, ?, ?)")
      .bind(id, aviso.titulo, aviso.cuerpo ?? null, aviso.url ?? "/").run();
  }
  const marcas = ids.map(() => "?").join(",");
  const { results } = await env.DB.prepare(`SELECT id, endpoint FROM push_suscripciones WHERE usuario_id IN (${marcas})`)
    .bind(...ids).all<{ id: number; endpoint: string }>();
  await Promise.all(results.map(async (s) => {
    try {
      if (!(await tocar(env, s.endpoint, CONTACTO))) await env.DB.prepare("DELETE FROM push_suscripciones WHERE id = ?").bind(s.id).run();
    } catch {
      /* sin red hacia el servicio de push: el aviso queda guardado y sale en la próxima */
    }
  }));
}

/** Usuarios activos, opcionalmente solo admins, sin contar a quien hizo la acción. */
export async function destinatarios(env: Env, opts: { soloAdmins?: boolean; excepto?: number; ademas?: (number | null)[] } = {}): Promise<number[]> {
  const { results } = await env.DB.prepare(`SELECT id FROM usuarios WHERE activo = 1 ${opts.soloAdmins ? "AND rol = 'admin'" : ""}`).all<{ id: number }>();
  const ids = results.map((r) => r.id);
  for (const x of opts.ademas ?? []) if (x) ids.push(x);
  return [...new Set(ids)].filter((id) => id !== opts.excepto);
}

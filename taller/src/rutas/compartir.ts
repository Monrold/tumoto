import { html, pagina } from "../html.ts";
import type { Env } from "../types.ts";
import { noEncontrado, registrar, type Ctx } from "../util.ts";
import { nombreMoto } from "./clientes.ts";
import { esVideo, servirArchivo } from "./detalle.ts";

/** Token largo y aleatorio: quien no tenga el enlace no puede adivinarlo. */
function nuevoToken(): string {
  const b = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Número para wa.me: 52 + 10 dígitos (México) si viene sin lada de país. */
export function numeroWhatsApp(tel: string | null | undefined): string | null {
  const d = (tel ?? "").replace(/\D/g, "");
  if (d.length === 10) return "52" + d;
  if (d.length === 12 && d.startsWith("52")) return d;
  if (d.length === 13 && d.startsWith("521")) return "52" + d.slice(3);
  return d.length >= 11 ? d : null;
}

export function mensajeCliente(o: { nombre: string; moto: string; enlace: string; lista: boolean }): string {
  const nombre = o.nombre.trim().split(/\s+/)[0] || o.nombre;
  return [
    `¡Qué onda, ${nombre}! 🏍️`,
    `Te comparto las fotos y videos del servicio de tu ${o.moto}:`,
    o.enlace,
    o.lista ? "Tu moto ya quedó lista, pásate por ella cuando gustes 💪" : "",
    "Cualquier duda, aquí andamos. — Tu Moto Custom",
  ].filter(Boolean).join("\n");
}

/** POST /servicios/:id/whatsapp — crea el enlace (si no existe) y abre WhatsApp con el mensaje listo. */
export async function mandarWhatsApp(c: Ctx): Promise<Response> {
  const s = await c.env.DB.prepare(
    `SELECT s.id, s.cliente_id, s.estado, s.enlace_cliente, cl.nombre, cl.telefono, m.marca, m.modelo, m.anio
     FROM servicios s JOIN clientes cl ON cl.id = s.cliente_id JOIN motos m ON m.id = s.moto_id WHERE s.id = ?`,
  ).bind(Number(c.params.id)).first<{ id: number; cliente_id: number; estado: string; enlace_cliente: string | null; nombre: string; telefono: string | null; marca: string | null; modelo: string | null; anio: string | null }>();
  if (!s) return noEncontrado();
  let token = s.enlace_cliente;
  if (!token) {
    token = nuevoToken();
    await c.env.DB.prepare("UPDATE servicios SET enlace_cliente = ? WHERE id = ?").bind(token, s.id).run();
  }
  const enlace = `${c.url.origin}/c/${token}`;
  const texto = mensajeCliente({ nombre: s.nombre, moto: nombreMoto(s) || "moto", enlace, lista: s.estado === "lista" || s.estado === "entregada" });
  const numero = numeroWhatsApp(s.telefono);
  await registrar(c.env, c.usuario, "abrió WhatsApp para mandar fotos y videos al cliente", { servicio_id: s.id, cliente_id: s.cliente_id });
  // Sin número válido, WhatsApp deja elegir el chat.
  const destino = `https://wa.me/${numero ?? ""}?text=${encodeURIComponent(texto)}`;
  return new Response(null, { status: 303, headers: { Location: destino } });
}

type Publico = { id: number; nombre: string; marca: string | null; modelo: string | null; anio: string | null };

async function servicioPorToken(env: Env, token: string) {
  if (!/^[A-Za-z0-9_-]{20,}$/.test(token)) return null;
  return env.DB.prepare(
    `SELECT s.id, cl.nombre, m.marca, m.modelo, m.anio FROM servicios s JOIN clientes cl ON cl.id = s.cliente_id JOIN motos m ON m.id = s.moto_id
     WHERE s.enlace_cliente = ?`,
  ).bind(token).first<Publico>();
}

/** Rutas públicas /c/:token y /c/:token/:foto — lo que ve el cliente, sin iniciar sesión. */
export async function vistaCliente(env: Env, req: Request, token: string, fotoId: string | null): Promise<Response> {
  const s = await servicioPorToken(env, token);
  if (!s) return noEncontrado();
  if (fotoId) {
    const f = await env.DB.prepare("SELECT r2_key, tipo FROM fotos WHERE id = ? AND servicio_id = ?").bind(Number(fotoId), s.id).first<{ r2_key: string; tipo: string }>();
    if (!f) return noEncontrado();
    return servirArchivo(env, req, f.r2_key, f.tipo);
  }
  const { results } = await env.DB.prepare("SELECT id, tipo, nota, etapa FROM fotos WHERE servicio_id = ? ORDER BY id")
    .bind(s.id).all<{ id: number; tipo: string; nota: string | null; etapa: string }>();
  const galeria = (lista: typeof results) => html`<div class="galeria">${lista.map((f) => html`<figure>
      ${esVideo(f.tipo)
        ? html`<video src="/c/${token}/${f.id}" controls preload="metadata" playsinline></video>`
        : html`<a href="/c/${token}/${f.id}" target="_blank"><img src="/c/${token}/${f.id}" alt="${f.nota ?? "Foto de tu moto"}" loading="lazy"></a>`}
      ${f.nota ? html`<figcaption>${f.nota}</figcaption>` : ""}
    </figure>`)}</div>`;
  const servicio = results.filter((f) => f.etapa !== "recepcion");
  const recepcion = results.filter((f) => f.etapa === "recepcion");
  return pagina({
    titulo: "Tu servicio",
    cuerpo: html`<div style="text-align:center;margin:8px 0 18px"><img src="/logo.svg?v=2" alt="Tu Moto Custom" style="height:56px"></div>
      <h1>Hola, ${s.nombre.split(/\s+/)[0]} 👋</h1>
      <p class="suave">Fotos y videos del servicio de tu ${nombreMoto(s) || "moto"} · Folio #${s.id}</p>
      ${servicio.length ? html`<h2>Servicio realizado</h2><div class="panel">${galeria(servicio)}</div>` : ""}
      ${recepcion.length ? html`<h2>Así llegó tu moto</h2><div class="panel">${galeria(recepcion)}</div>` : ""}
      ${results.length === 0 ? html`<p>Todavía no hay fotos. Pronto te mandamos el avance.</p>` : ""}`,
  });
}

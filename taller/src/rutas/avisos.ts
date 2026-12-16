import { ahoraLocal, fechaLocal, horaLocal, html, raw } from "../html.ts";
import { ICONO_192_BASE64, ICONO_512_BASE64 } from "../iconos.ts";
import { destinatarios, llavePublica, notificar } from "../push.ts";
import type { Env } from "../types.ts";
import { type Ctx } from "../util.ts";

/** Archivos públicos para instalar la app en el celular (PWA). */
export function archivoPwa(ruta: string): Response | null {
  if (ruta === "/manifest.webmanifest") {
    return new Response(JSON.stringify({
      name: "Tu Moto Custom · Taller",
      short_name: "Taller Tu Moto",
      start_url: "/",
      scope: "/",
      display: "standalone",
      background_color: "#0b0b0c",
      theme_color: "#000000",
      lang: "es-MX",
      icons: [
        { src: "/icono-192.png?v=2", sizes: "192x192", type: "image/png", purpose: "any maskable" },
        { src: "/icono-512.png?v=2", sizes: "512x512", type: "image/png", purpose: "any maskable" },
      ],
    }), { headers: { "Content-Type": "application/manifest+json", "Cache-Control": "public, max-age=3600" } });
  }
  if (ruta === "/icono-192.png" || ruta === "/icono-512.png") {
    const b64 = ruta === "/icono-192.png" ? ICONO_192_BASE64 : ICONO_512_BASE64;
    return new Response(Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)), { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" } });
  }
  if (ruta === "/sw.js") {
    return new Response(SW, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache", "Service-Worker-Allowed": "/" } });
  }
  return null;
}

/** Service worker: recibe el "toque" (sin contenido) y pide los avisos pendientes con la sesión del usuario. */
const SW = `
self.addEventListener('install', function(){ self.skipWaiting(); });
self.addEventListener('activate', function(e){ e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', function(){ /* sin caché: la app siempre necesita internet */ });
self.addEventListener('push', function(e){
  var generico = function(){ return self.registration.showNotification('Taller Tu Moto', { body: 'Tienes avisos nuevos', icon: '/icono-192.png?v=2', data: { url: '/' } }); };
  e.waitUntil(fetch('/api/notificaciones', { credentials: 'include' })
    .then(function(r){ return r.ok ? r.json() : []; })
    .then(function(lista){
      if (!lista.length) return generico();
      return Promise.all(lista.map(function(n){
        return self.registration.showNotification(n.titulo, { body: n.cuerpo || '', icon: '/icono-192.png?v=2', badge: '/icono-192.png?v=2', tag: 'aviso-' + n.id, data: { url: n.url || '/' } });
      }));
    })
    .catch(generico));
});
self.addEventListener('notificationclick', function(e){
  e.notification.close();
  var url = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function(ws){
    for (var i = 0; i < ws.length; i++) if ('focus' in ws[i]) { ws[i].navigate(url); return ws[i].focus(); }
    return self.clients.openWindow(url);
  }));
});
`;

export async function apiLlave(c: Ctx): Promise<Response> {
  return Response.json({ publica: await llavePublica(c.env) });
}

async function leerJson(req: Request): Promise<Record<string, unknown>> {
  try {
    const v = await req.json();
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export async function apiSuscribir(c: Ctx): Promise<Response> {
  const { endpoint } = await leerJson(c.req);
  if (typeof endpoint !== "string" || !/^https:\/\//.test(endpoint) || endpoint.length > 1000) return new Response("Suscripción inválida", { status: 400 });
  await c.env.DB.prepare(
    "INSERT INTO push_suscripciones (usuario_id, endpoint) VALUES (?, ?) ON CONFLICT(endpoint) DO UPDATE SET usuario_id = excluded.usuario_id",
  ).bind(c.usuario.id, endpoint).run();
  return Response.json({ ok: true });
}

export async function apiQuitar(c: Ctx): Promise<Response> {
  const { endpoint } = await leerJson(c.req);
  if (typeof endpoint === "string") await c.env.DB.prepare("DELETE FROM push_suscripciones WHERE endpoint = ? AND usuario_id = ?").bind(endpoint, c.usuario.id).run();
  return Response.json({ ok: true });
}

export async function apiPrueba(c: Ctx): Promise<Response> {
  await notificar(c.env, [c.usuario.id], { titulo: "🔔 Aviso de prueba", cuerpo: "Así te van a llegar los avisos del taller.", url: "/" });
  return Response.json({ ok: true });
}

/** Lo que el service worker muestra: lo no entregado y lo muy reciente (por si hay varios celulares). */
export async function apiNotificaciones(c: Ctx): Promise<Response> {
  const { results } = await c.env.DB.prepare(
    `SELECT id, titulo, cuerpo, url FROM notificaciones
     WHERE usuario_id = ? AND (entregada = 0 OR creado > datetime('now', '-3 minutes'))
     ORDER BY id DESC LIMIT 5`,
  ).bind(c.usuario.id).all<{ id: number; titulo: string; cuerpo: string | null; url: string | null }>();
  if (results.length) await c.env.DB.prepare("UPDATE notificaciones SET entregada = 1 WHERE usuario_id = ? AND entregada = 0").bind(c.usuario.id).run();
  return Response.json(results);
}

/** Bloque de "Mi cuenta" para activar los avisos en este celular. */
export function panelAvisos() {
  return html`<div class="panel" style="max-width:420px" id="avisos">
      <h2 style="margin-top:0">🔔 Avisos en este celular</h2>
      <p class="suave" style="margin-top:0">Te avisa cuando llega una moto, cuando te asignan una, cuando una queda lista y cuando una entrega ya va tarde.</p>
      <p class="suave" style="font-size:13px">En iPhone primero instala la app: en Safari toca <strong>Compartir → Agregar a inicio</strong> y ábrela desde ese ícono. En Android, Chrome te ofrece <strong>Instalar app</strong>.</p>
      <div class="acciones">
        <button type="button" id="btn-avisos">Activar avisos aquí</button>
        <button type="button" class="sec" id="btn-prueba" hidden>Mandar aviso de prueba</button>
      </div>
      <p class="suave" id="estado-avisos" role="status"></p>
    </div>
    <script>${raw(JS_AVISOS)}</script>`;
}

const JS_AVISOS = `
(function(){
  var btn = document.getElementById('btn-avisos'), prueba = document.getElementById('btn-prueba'), estado = document.getElementById('estado-avisos');
  function msg(t){ estado.textContent = t; }
  function u8(b64){ b64 = b64.replace(/-/g, '+').replace(/_/g, '/'); while (b64.length % 4) b64 += '='; var s = atob(b64), a = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; }
  var soporta = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (!soporta) { btn.disabled = true; msg('Este navegador no puede recibir avisos. En iPhone instala la app (Compartir → Agregar a inicio) y ábrela desde el ícono.'); return; }
  navigator.serviceWorker.register('/sw.js').then(function(reg){ return reg.pushManager.getSubscription(); }).then(function(sub){
    if (sub && Notification.permission === 'granted') { btn.textContent = 'Avisos activados ✓'; prueba.hidden = false; }
  });
  btn.addEventListener('click', function(){
    btn.disabled = true; msg('Activando…');
    Notification.requestPermission().then(function(p){
      if (p !== 'granted') throw new Error('permiso');
      return Promise.all([navigator.serviceWorker.register('/sw.js').then(function(){ return navigator.serviceWorker.ready; }), fetch('/api/push/llave').then(function(r){ return r.json(); })]);
    }).then(function(x){
      return x[0].pushManager.getSubscription().then(function(s){ return s || x[0].pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: u8(x[1].publica) }); });
    }).then(function(sub){
      return fetch('/api/push/suscribir', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint }) });
    }).then(function(r){
      if (!r.ok) throw new Error();
      btn.textContent = 'Avisos activados ✓'; prueba.hidden = false; msg('Listo. Prueba con el botón de aviso de prueba.');
    }).catch(function(e){
      btn.disabled = false;
      msg(e && e.message === 'permiso' ? 'No se dio permiso. Actívalo en los ajustes del navegador para este sitio y vuelve a intentar.' : 'No se pudo activar. Revisa tu conexión y vuelve a intentar.');
    });
  });
  prueba.addEventListener('click', function(){
    prueba.disabled = true; msg('Mandando…');
    fetch('/api/push/prueba', { method: 'POST' }).then(function(){ msg('Enviado. Debe llegarte en unos segundos.'); prueba.disabled = false; });
  });
})();
`;

/** Cada 15 minutos: avisa una sola vez de las entregas prometidas que ya van tarde. */
export async function revisarAtrasos(env: Env): Promise<number> {
  const ahora = ahoraLocal();
  const { results } = await env.DB.prepare(
    `SELECT s.id, s.mecanico_id, s.fecha_promesa, s.hora_promesa, cl.nombre AS cliente, m.marca, m.modelo
     FROM servicios s JOIN clientes cl ON cl.id = s.cliente_id JOIN motos m ON m.id = s.moto_id
     WHERE s.estado NOT IN ('lista', 'entregada') AND s.aviso_tarde = 0 AND s.fecha_promesa IS NOT NULL
       AND (s.fecha_promesa || 'T' || coalesce(s.hora_promesa, '23:59')) < ?`,
  ).bind(ahora).all<{ id: number; mecanico_id: number | null; fecha_promesa: string; hora_promesa: string | null; cliente: string; marca: string | null; modelo: string | null }>();
  for (const s of results) {
    await env.DB.prepare("UPDATE servicios SET aviso_tarde = 1 WHERE id = ?").bind(s.id).run();
    const para = await destinatarios(env, { soloAdmins: true, ademas: [s.mecanico_id] });
    await notificar(env, para, {
      titulo: `⏰ Entrega atrasada: ${[s.marca, s.modelo].filter(Boolean).join(" ") || "moto"} #${s.id}`,
      cuerpo: `${s.cliente} · se prometió para el ${fechaLocal(s.fecha_promesa, false)}${s.hora_promesa ? ` a las ${horaLocal(s.hora_promesa)}` : ""}`,
      url: `/servicios/${s.id}`,
    });
  }
  return results.length;
}

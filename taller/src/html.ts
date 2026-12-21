import type { Usuario } from "./types.ts";

/** Texto seguro para meter en HTML. */
export function esc(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Marca HTML ya escapado para que no se escape otra vez. */
export class Raw {
  v: string;
  constructor(v: string) {
    this.v = v;
  }
  toString() {
    return this.v;
  }
}
export const raw = (v: string) => new Raw(v);

/** Plantilla: escapa todo lo interpolado salvo Raw y arreglos de Raw. */
export function html(strings: TemplateStringsArray, ...vals: unknown[]): Raw {
  let out = strings[0];
  vals.forEach((v, i) => {
    out += valor(v) + strings[i + 1];
  });
  return new Raw(out);
}

function valor(v: unknown): string {
  if (v instanceof Raw) return v.v;
  if (Array.isArray(v)) return v.map(valor).join("");
  if (v === null || v === undefined || v === false) return "";
  return esc(v);
}

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/** Ahora en hora de México, como lo pide un <input type="datetime-local">. */
export function ahoraLocal(): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date()).map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** "2026-12-15T09:30" -> "15-dic, 9:30 a.m." (ya viene en hora de México). Sin hora -> "15-dic". */
export function fechaLocal(v: string | null | undefined, conHora = true): string {
  const m = (v ?? "").match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (!m) return v ?? "";
  const dia = `${Number(m[3])}-${MESES[Number(m[2]) - 1]}`;
  if (!conHora || m[4] === undefined) return dia;
  return `${dia}, ${horaLocal(`${m[4]}:${m[5]}`)}`;
}

/** "17:00" -> "5:00 p.m." */
export function horaLocal(v: string | null | undefined): string {
  const m = (v ?? "").match(/^(\d{2}):(\d{2})/);
  if (!m) return v ?? "";
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? "a.m." : "p.m."}`;
}

export function fecha(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso.includes("T") ? iso : iso.replace(" ", "T") + "Z");
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString("es-MX", {
    timeZone: "America/Mexico_City",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const CSS = `
:root{--bg:#0b0b0c;--panel:#161618;--panel2:#202023;--borde:#33333a;--txt:#f4f4f5;--suave:#a1a1aa;--acento:#facc15;--acento2:#fde047;--ok:#22c55e;--err:#ef4444}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--txt);font:15px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
a{color:var(--acento2)}
header.top{display:flex;align-items:center;gap:16px;padding:10px 16px;background:#000;border-bottom:3px solid var(--acento);flex-wrap:wrap}
header.top .marca{display:flex;align-items:center;gap:8px;font-weight:700;color:var(--txt);text-decoration:none;font-size:13px;letter-spacing:.08em;text-transform:uppercase}
header.top .marca img{height:40px;width:auto;display:block;flex-shrink:0}
header.top .marca span{color:var(--acento)}
.logo-login{display:block;width:220px;max-width:70%;margin:0 auto 6px}
header.top nav{display:flex;gap:4px;flex-wrap:wrap;flex:1}
header.top nav a{color:var(--suave);text-decoration:none;padding:6px 10px;border-radius:6px}
header.top nav a.activo,header.top nav a:hover{color:var(--txt);background:var(--panel2)}
header.top .yo{color:var(--suave);font-size:13px;display:flex;gap:10px;align-items:center}
main{padding:16px;max-width:1100px;margin:0 auto}
main.ancho{max-width:none}
h1{font-size:22px;margin:4px 0 16px}
h2{font-size:17px;margin:20px 0 10px}
.panel{background:var(--panel);border:1px solid var(--borde);border-radius:10px;padding:16px;margin-bottom:16px}
label{display:block;font-size:13px;color:var(--suave);margin:10px 0 4px}
input,select,textarea{width:100%;padding:9px 10px;border-radius:7px;border:1px solid var(--borde);background:#141417;color:var(--txt);font:inherit}
textarea{min-height:80px;resize:vertical}
input:focus,select:focus,textarea:focus{outline:2px solid var(--acento);outline-offset:0;border-color:transparent}
button,.btn{display:inline-block;padding:9px 14px;border-radius:7px;border:1px solid var(--acento);background:var(--acento);color:#111;font:inherit;font-weight:600;cursor:pointer;text-decoration:none}
button.sec,.btn.sec{background:transparent;color:var(--txt);border-color:var(--borde)}
button.peligro{background:transparent;color:var(--err);border-color:var(--err)}
button:focus-visible,.btn:focus-visible,a:focus-visible{outline:2px solid var(--acento2);outline-offset:2px}
.fila{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:0 12px}
.acciones{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px;align-items:center}
.aviso{padding:10px 12px;border-radius:7px;margin-bottom:14px;background:#3b1414;border:1px solid var(--err)}
.aviso.ok{background:#12301c;border-color:var(--ok)}
.suave{color:var(--suave)}
table{width:100%;border-collapse:collapse}
th,td{text-align:left;padding:8px;border-bottom:1px solid var(--borde);vertical-align:top}
th{color:var(--suave);font-weight:500;font-size:13px}
.tabla{overflow-x:auto}
.etq{display:inline-block;font-size:12px;padding:2px 8px;border-radius:99px;background:var(--panel2);border:1px solid var(--borde);color:var(--suave)}
.etq.admin{color:var(--acento2);border-color:var(--acento)}
.login{max-width:360px;margin:10vh auto}
/* Kanban */
.tablero{display:flex;gap:12px;overflow-x:auto;padding-bottom:12px;align-items:flex-start}
.col{flex:0 0 270px;background:var(--panel);border:1px solid var(--borde);border-radius:10px;display:flex;flex-direction:column;max-height:calc(100vh - 150px)}
.col h3{margin:0;padding:10px 12px;font-size:14px;display:flex;justify-content:space-between;border-bottom:1px solid var(--borde)}
.col .lista{padding:8px;overflow-y:auto;min-height:80px;flex:1}
.col.sobre{outline:2px dashed var(--acento);outline-offset:-4px}
.tarjeta{display:block;background:var(--panel2);border:1px solid var(--borde);border-radius:8px;padding:10px;margin-bottom:8px;color:var(--txt);text-decoration:none;cursor:grab}
.tarjeta:hover{border-color:var(--acento)}
.tarjeta .t1{font-weight:600}
.tarjeta .t2{font-size:13px;color:var(--suave);margin-top:2px}
.tarjeta .t3{font-size:12px;color:var(--suave);margin-top:6px;display:flex;justify-content:space-between;gap:6px}
.aviso-push{display:flex;gap:10px;align-items:center;background:var(--panel2);border:1px solid var(--acento);border-radius:8px;padding:8px 12px;margin-bottom:12px;font-size:14px}
.aviso-push button{margin-left:auto;padding:2px 8px}
.tarjeta .tarde{color:var(--err);font-weight:600}
.tarjeta.arrastrando{opacity:.4}
.tarjeta.cita{cursor:default;border-style:dashed}
.col-citas h3,.col-recontacto h3{color:var(--acento)}
.tarjeta select{margin-top:8px;padding:5px;font-size:13px}
.subir-archivos{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.subir-archivos input[type=file]{position:absolute;width:1px;height:1px;opacity:0;overflow:hidden}
.subir-archivos input[type=file]:focus-visible+label{outline:2px solid var(--acento2);outline-offset:2px}
.subir-archivos label{margin:0;cursor:pointer;font-size:15px}
.menu-archivos{position:relative}
.firmas{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:12px}
.firma-item{background:var(--panel2);border:1px solid var(--borde);border-radius:9px;padding:10px;display:flex;flex-direction:column;gap:8px}
.firma-item img{background:#fff;border-radius:6px;width:100%;height:64px;object-fit:contain}
.sin-firma{height:64px;border:1px dashed var(--borde);border-radius:6px;display:flex;align-items:center;justify-content:center;color:var(--suave);font-size:13px}
.firma-item button{padding:6px 10px;font-size:14px}
.pad-firma{position:fixed;inset:0;z-index:100;background:rgba(0,0,0,.85);display:flex;align-items:center;justify-content:center;padding:12px}
.pad-firma[hidden]{display:none}
.pad-caja{background:var(--panel);border:1px solid var(--borde);border-radius:12px;padding:14px}
.pad-titulo{margin:0 0 8px;font-weight:700;font-size:18px}
.pad-firma canvas{display:block;background:#fff;border-radius:8px;touch-action:none}
.menu-archivos summary{list-style:none}
.menu-archivos summary::-webkit-details-marker{display:none}
.menu-archivos .menu{position:absolute;z-index:20;top:calc(100% + 6px);left:0;min-width:210px;background:var(--panel2);border:1px solid var(--borde);border-radius:9px;padding:6px;box-shadow:0 8px 24px rgba(0,0,0,.5)}
.menu-archivos .menu label{display:block;padding:11px 12px;border-radius:6px;color:var(--txt)}
.menu-archivos .menu label:hover{background:var(--panel)}
.subir-archivos label.sec{color:var(--txt)}
.kpis{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}
.kpi{background:var(--panel);border:1px solid var(--borde);border-radius:10px;padding:12px 14px}
.kpi-v{font-size:24px;font-weight:700;color:var(--acento)}
.barra{position:relative;display:flex;align-items:center;gap:8px;min-width:140px}
.barra span{display:block;height:12px;background:var(--acento);border-radius:3px;min-width:2px}
.barra b{font-weight:600}
.tomadas{display:grid;grid-template-columns:repeat(auto-fill,minmax(84px,1fr));gap:8px;margin-top:10px}
.tomadas:empty{display:none}
.tomadas figure{margin:0}
.tomadas img,.tomadas .video-min{width:100%;aspect-ratio:1;object-fit:cover;border-radius:6px;border:1px solid var(--borde);display:block}
.tomadas .video-min{display:flex;align-items:center;justify-content:center;font-size:28px;background:#000}
.tomadas figcaption{font-size:12px;color:var(--suave);margin-top:2px}
.galeria{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:12px;margin-top:16px}
.galeria figure{margin:0}
.galeria img,.galeria video{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:7px;border:1px solid var(--borde);display:block}
.galeria video{background:#000}
.galeria figcaption{font-size:13px;margin-top:4px}
.grupo{border:1px solid var(--borde);border-radius:8px;padding:8px 12px 12px;margin:12px 0 0}
.grupo legend{font-size:13px;color:var(--suave);padding:0 4px}
.casillas{display:flex;flex-wrap:wrap;gap:6px 18px}
label.casilla{display:flex;align-items:center;gap:6px;color:var(--txt);font-size:14px;margin:4px 0;cursor:pointer}
label.casilla input{width:18px;height:18px;accent-color:var(--acento)}
table.refacciones td{padding:3px}
table.refacciones input,table.refacciones select{padding:6px 5px}
table.refacciones select{font-size:14px}
.vacia{color:var(--suave);font-size:13px;text-align:center;padding:16px 4px}
@media (hover:hover) and (pointer:fine){.tarjeta select.movil{display:none}}
@media (max-width:640px){header.top{gap:8px 12px;padding:10px 12px}header.top .marca{flex:1}header.top nav{order:3;flex-basis:100%;flex-wrap:nowrap;overflow-x:auto}main{padding:12px}h1{font-size:19px}.col{flex-basis:82vw}}
`;

/** Registra el service worker y, si no se han activado los avisos en este celular, lo sugiere. */
const JS_PWA = `
(function(){
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js').catch(function(){});
  if (!('PushManager' in window) || !('Notification' in window) || Notification.permission !== 'default') return;
  if (location.pathname === '/cuenta' || localStorage.getItem('avisos-cerrado')) return;
  var main = document.querySelector('main'); if (!main) return;
  var d = document.createElement('div'); d.className = 'aviso-push';
  d.innerHTML = '🔔 <a href="/cuenta#avisos">Activa los avisos en este celular</a> para enterarte cuando llega o sale una moto. <button type="button" class="sec" aria-label="Cerrar">✕</button>';
  d.querySelector('button').onclick = function(){ localStorage.setItem('avisos-cerrado', '1'); d.remove(); };
  main.insertBefore(d, main.firstChild);
})();
`;

export function pagina(opts: { titulo: string; usuario?: Usuario | null; activo?: string; ancho?: boolean; cuerpo: Raw }): Response {
  const u = opts.usuario;
  const link = (href: string, txt: string, id: string) =>
    html`<a href="${href}" class="${opts.activo === id ? "activo" : ""}">${txt}</a>`;
  const cabecera = u
    ? html`<header class="top">
        <a class="marca" href="/" aria-label="Tu Moto Custom · Taller, ir al tablero"><img src="/logo.svg?v=2" alt=""><span>Custom · Taller</span></a>
        <nav>
          ${link("/", "Tablero", "tablero")}
          ${link("/citas", "Citas", "citas")}
          ${link("/clientes", "Clientes", "clientes")}
          ${u.rol === "admin" ? [link("/mecanicos", "Mecánicos", "mecanicos"), link("/bitacora", "Bitácora", "bitacora"), link("/google", "Google", "google"), link("/metricas", "Métricas", "metricas")] : ""}
        </nav>
        <div class="yo">
          <a href="/cuenta">${u.nombre}</a>
          <form method="post" action="/logout" style="margin:0"><button class="sec" style="padding:5px 10px">Salir</button></form>
        </div>
      </header>`
    : "";
  const doc = html`<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" type="image/png" href="/icono-192.png?v=2">
<link rel="apple-touch-icon" href="/icono-192.png?v=2">
<meta name="theme-color" content="#000000">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Taller Tu Moto">
<title>${opts.titulo} · Taller Tu Moto Custom</title>
<style>${raw(CSS)}</style>
</head>
<body>
${cabecera}
<main class="${opts.ancho ? "ancho" : ""}">${opts.cuerpo}</main>
${u ? html`<script>${raw(JS_PWA)}</script>` : ""}
</body>
</html>`;
  return new Response(doc.v, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "same-origin",
    },
  });
}

export function aviso(msg: string | null | undefined, ok = false): Raw | string {
  return msg ? html`<div class="aviso ${ok ? "ok" : ""}" role="${ok ? "status" : "alert"}">${msg}</div>` : "";
}

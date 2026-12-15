import type { Env } from "./types.ts";
import { LOGO_SVG } from "./logo.ts";
import { usuarioDeSesion } from "./auth.ts";
import { noEncontrado, redirigir, type Ctx } from "./util.ts";
import { cuenta, login, logout, paginaLogin, setup } from "./rutas/sesion.ts";
import { bitacora, crearMecanico, editarMecanico, listaMecanicos } from "./rutas/mecanicos.ts";
import { actualizarCliente, agregarMoto, expediente, listaClientes } from "./rutas/clientes.ts";
import { agregarObservacion, borrarFoto, borrarObservacion, generarHoja, subirFotos, verDocumento, verFoto } from "./rutas/detalle.ts";
import { mandarWhatsApp, vistaCliente } from "./rutas/compartir.ts";
import { apiLlave, apiNotificaciones, apiPrueba, apiQuitar, apiSuscribir, archivoPwa, revisarAtrasos } from "./rutas/avisos.ts";
import { actualizarServicio, apiEstado, crearServicio, detalleServicio, nuevoServicio, tablero } from "./rutas/servicios.ts";

type Handler = (c: Ctx) => Promise<Response>;
const rutas: [string, string, Handler][] = [
  ["GET", "/", tablero],
  ["GET", "/servicios/nuevo", nuevoServicio],
  ["POST", "/servicios", crearServicio],
  ["GET", "/servicios/:id", detalleServicio],
  ["POST", "/servicios/:id", actualizarServicio],
  ["POST", "/api/servicios/:id/estado", apiEstado],
  ["POST", "/servicios/:id/observaciones", agregarObservacion],
  ["POST", "/observaciones/:id/borrar", borrarObservacion],
  ["POST", "/servicios/:id/fotos", subirFotos],
  ["GET", "/fotos/:id", verFoto],
  ["POST", "/fotos/:id/borrar", borrarFoto],
  ["POST", "/servicios/:id/hoja", generarHoja],
  ["POST", "/servicios/:id/whatsapp", mandarWhatsApp],
  ["GET", "/documentos/:id", verDocumento],
  ["GET", "/clientes", listaClientes],
  ["GET", "/clientes/:id", expediente],
  ["POST", "/clientes/:id", actualizarCliente],
  ["POST", "/clientes/:id/motos", agregarMoto],
  ["GET", "/mecanicos", listaMecanicos],
  ["POST", "/mecanicos", crearMecanico],
  ["GET", "/mecanicos/:id", editarMecanico],
  ["POST", "/mecanicos/:id", editarMecanico],
  ["GET", "/bitacora", bitacora],
  ["GET", "/cuenta", cuenta],
  ["GET", "/api/push/llave", apiLlave],
  ["POST", "/api/push/suscribir", apiSuscribir],
  ["POST", "/api/push/quitar", apiQuitar],
  ["POST", "/api/push/prueba", apiPrueba],
  ["GET", "/api/notificaciones", apiNotificaciones],
  ["POST", "/cuenta", cuenta],
];

export function encontrarRuta(metodo: string, ruta: string): { h: Handler; params: Record<string, string> } | null {
  const partes = ruta.replace(/\/+$/, "").split("/");
  for (const [m, patron, h] of rutas) {
    if (m !== metodo) continue;
    const pp = patron.replace(/\/+$/, "").split("/");
    if (pp.length !== partes.length) continue;
    const params: Record<string, string> = {};
    let ok = true;
    for (let i = 0; i < pp.length; i++) {
      if (pp[i].startsWith(":")) {
        if (!/^\d+$/.test(partes[i])) { ok = false; break; }
        params[pp[i].slice(1)] = partes[i];
      } else if (pp[i] !== partes[i]) { ok = false; break; }
    }
    if (ok) return { h, params };
  }
  return null;
}

export default {
  async fetch(req: Request, env: Env, ejecucion: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const metodo = req.method === "HEAD" ? "GET" : req.method;

    // Protección CSRF: todo POST debe venir de esta misma app.
    if (metodo !== "GET") {
      const origen = req.headers.get("Origin");
      if (origen && origen !== url.origin) return new Response("Origen no permitido", { status: 403 });
    }

    const pwa = metodo === "GET" ? archivoPwa(url.pathname) : null;
    if (pwa) return pwa;
    if (url.pathname === "/logo.svg") {
      return new Response(LOGO_SVG, { headers: { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400" } });
    }
    if (url.pathname === "/login") {
      if (metodo === "POST") return login(env, req);
      if (await usuarioDeSesion(env, req)) return redirigir("/");
      return paginaLogin();
    }
    if (url.pathname === "/logout" && metodo === "POST") return logout(env, req);
    if (url.pathname === "/setup") return setup(env, req);
    // Enlace privado del cliente (sin sesión): /c/<token> y /c/<token>/<foto>
    const cli = url.pathname.match(/^\/c\/([A-Za-z0-9_-]+)(?:\/(\d+))?\/?$/);
    if (cli && metodo === "GET") return vistaCliente(env, req, cli[1], cli[2] ?? null);

    const usuario = await usuarioDeSesion(env, req);
    if (!usuario) {
      if (url.pathname.startsWith("/api/")) return new Response("Sesión vencida", { status: 401 });
      return redirigir("/login");
    }
    const r = encontrarRuta(metodo, url.pathname === "/" ? "/" : url.pathname);
    if (!r) return noEncontrado();
    return r.h({ env, req, url, usuario, params: r.params, espera: (p) => ejecucion.waitUntil(p.catch((e) => console.error(e))) });
  },

  /** Cron (ver wrangler.toml): avisos de entregas atrasadas. */
  async scheduled(_evento: ScheduledController, env: Env, ejecucion: ExecutionContext): Promise<void> {
    ejecucion.waitUntil(revisarAtrasos(env));
  },
} satisfies ExportedHandler<Env>;

import type { Env } from "./types.ts";
import { LOGO_SVG } from "./logo.ts";
import { usuarioDeSesion } from "./auth.ts";
import { noEncontrado, redirigir, type Ctx } from "./util.ts";
import { cuenta, login, logout, paginaLogin, setup } from "./rutas/sesion.ts";
import { metricas } from "./rutas/metricas.ts";
import { bitacora, crearMecanico, editarMecanico, listaMecanicos } from "./rutas/mecanicos.ts";
import { actualizarCliente, agregarMoto, expediente, listaClientes } from "./rutas/clientes.ts";
import { agregarObservacion, borrarFoto, borrarObservacion, generarHoja, guardarFirma, subirFotos, verFirma, verDocumento, verFoto } from "./rutas/detalle.ts";
import { mandarWhatsApp, vistaCliente } from "./rutas/compartir.ts";
import { apiLlave, apiNotificaciones, apiPrueba, apiQuitar, apiSuscribir, archivoPwa, revisarAtrasos } from "./rutas/avisos.ts";
import { avisoCitas, descartarCita, recontactoListo, recorrerCita, callbackGoogle, conectarGoogle, desconectarGoogle, elegirCalendario, paginaCitas, paginaGoogle, sincronizarAhora } from "./rutas/google.ts";
import { sincronizarDrive } from "./drive.ts";
import { paginaPrivacidad } from "./rutas/privacidad.ts";
import { actualizarServicio, apiEstado, crearServicio, detalleServicio, eliminarServicio, nuevoServicio, tablero } from "./rutas/servicios.ts";

type Handler = (c: Ctx) => Promise<Response>;
const rutas: [string, string, Handler][] = [
  ["GET", "/", tablero],
  ["GET", "/servicios/nuevo", nuevoServicio],
  ["POST", "/servicios", crearServicio],
  ["GET", "/servicios/:id", detalleServicio],
  ["POST", "/servicios/:id", actualizarServicio],
  ["POST", "/servicios/:id/eliminar", eliminarServicio],
  ["POST", "/api/servicios/:id/estado", apiEstado],
  ["POST", "/servicios/:id/observaciones", agregarObservacion],
  ["POST", "/observaciones/:id/borrar", borrarObservacion],
  ["POST", "/servicios/:id/fotos", subirFotos],
  ["GET", "/fotos/:id", verFoto],
  ["POST", "/fotos/:id/borrar", borrarFoto],
  ["POST", "/servicios/:id/hoja", generarHoja],
  ["POST", "/servicios/:id/firma", guardarFirma],
  ["GET", "/servicios/:id/firma/cliente", (c) => verFirma(c, "cliente")],
  ["GET", "/servicios/:id/firma/encargado", (c) => verFirma(c, "encargado")],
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
  ["GET", "/metricas", metricas],
  ["GET", "/cuenta", cuenta],
  ["GET", "/citas", paginaCitas],
  ["POST", "/citas/recorrer", recorrerCita],
  ["POST", "/citas/descartar", descartarCita],
  ["POST", "/citas/recontacto/listo", recontactoListo],
  ["GET", "/google", paginaGoogle],
  ["GET", "/google/conectar", conectarGoogle],
  ["GET", "/google/callback", callbackGoogle],
  ["POST", "/google/desconectar", desconectarGoogle],
  ["POST", "/google/calendario", elegirCalendario],
  ["POST", "/google/sincronizar", sincronizarAhora],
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
    if (url.pathname === "/privacidad" && metodo === "GET") return paginaPrivacidad();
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

  /** Crons (ver wrangler.toml). Las horas están en UTC; México es UTC-6. */
  async scheduled(evento: ScheduledController, env: Env, ejecucion: ExecutionContext): Promise<void> {
    const tarea = async () => {
      if (evento.cron === "45 14 * * 1-6") return avisoCitas(env, "manana"); // 8:45 a.m.
      await revisarAtrasos(env);
      // Cada media hora (desde las 9:30 hasta el cierre): citas que no han llegado o no se registraron.
      if (new Date(evento.scheduledTime).getUTCMinutes() % 30 === 0) await avisoCitas(env, "pendientes").catch((e) => console.error(e));
      await sincronizarDrive(env);
    };
    ejecucion.waitUntil(tarea().catch((e) => console.error(e)));
  },
} satisfies ExportedHandler<Env>;

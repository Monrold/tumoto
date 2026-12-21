import { ahoraLocal, aviso, fechaLocal, horaLocal, html, pagina } from "../html.ts";
import { sincronizarDrive } from "../drive.ts";
import { calendarios, canjearCodigo, eventoPorId, eventosDelDia, googleConfigurado, guardarConfig, leerConfig, moverEvento, puedeEditarCitas, urlAutorizacion, urlCarpeta, type ConexionGoogle, type Evento } from "../google.ts";
import { destinatarios, notificar } from "../push.ts";
import type { Env } from "../types.ts";
import { conMensaje, formulario, prohibido, redirigir, registrar, type Ctx } from "../util.ts";

const COOKIE_ESTADO = "g_estado";

/** GET /google — conexión con Google (solo admin). */
export async function paginaGoogle(c: Ctx): Promise<Response> {
  if (c.usuario.rol !== "admin") return prohibido();
  const conexion = await leerConfig<ConexionGoogle>(c.env, "google");
  const raiz = await leerConfig<string>(c.env, "drive_raiz");
  const calActual = (await leerConfig<string>(c.env, "calendario")) ?? "primary";
  let cals: { id: string; summary: string; primary?: boolean }[] = [];
  let errorCal = "";
  if (conexion) {
    try {
      cals = await calendarios(c.env);
    } catch (e) {
      errorCal = String(e instanceof Error ? e.message : e);
    }
  }
  const pend = await c.env.DB.prepare("SELECT (SELECT COUNT(*) FROM fotos WHERE drive_file_id IS NULL) + (SELECT COUNT(*) FROM documentos WHERE drive_file_id IS NULL) AS n").first<{ n: number }>();
  return pagina({
    titulo: "Google",
    usuario: c.usuario,
    activo: "google",
    cuerpo: html`<h1>Conexión con Google</h1>
      ${aviso(c.url.searchParams.get("err"))}${aviso(c.url.searchParams.get("ok"), true)}
      <div class="panel" style="max-width:640px">
        ${!googleConfigurado(c.env)
          ? html`<p>Falta guardar en Cloudflare los secretos <code>GOOGLE_CLIENT_ID</code> y <code>GOOGLE_CLIENT_SECRET</code> (Workers y Pages → tumoto-taller → Configuración → Variables y secretos).</p>`
          : conexion
            ? html`<p>✅ Conectado${conexion.correo ? html` con <strong>${conexion.correo}</strong>` : ""} desde el ${fechaLocal(conexion.conectado.slice(0, 10), false)}.</p>
              <form method="post" action="/google/desconectar" class="acciones" onsubmit="return confirm('¿Desconectar Google? Ya no se copiarán archivos a Drive ni se revisará el Calendar.')">
                <a class="btn sec" href="/google/conectar">Volver a conectar</a><button class="peligro">Desconectar</button>
              </form>`
            : html`<p>Conecta la cuenta de Google del taller para revisar las citas del Calendar y guardar copias en Drive.</p>
              <p class="suave" style="font-size:13px">Google te dirá que la app "no está verificada": es normal porque es tuya. Toca <strong>Configuración avanzada → Ir a Taller Tu Moto</strong> y acepta.</p>
              <div class="acciones"><a class="btn" href="/google/conectar">Conectar Google</a></div>`}
      </div>
      ${conexion ? html`
      <div class="panel" style="max-width:640px">
        <h2 style="margin-top:0">📅 Calendario de citas</h2>
        ${errorCal ? html`<p class="suave">No se pudo leer la lista de calendarios: ${errorCal}</p>` : html`
        <form method="post" action="/google/calendario" class="acciones">
          <select name="calendario" aria-label="Calendario de citas" style="max-width:380px">
            ${cals.map((k) => html`<option value="${k.primary ? "primary" : k.id}" ${(k.primary ? "primary" : k.id) === calActual ? "selected" : ""}>${k.summary}${k.primary ? " (principal)" : ""}</option>`)}
          </select>
          <button class="sec">Usar este</button>
        </form>`}
        <p class="suave" style="font-size:13px">Las citas de ese calendario se comparan con las motos que entran. Míralas en <a href="/citas">Citas de hoy</a>.</p>
      </div>
      <div class="panel" style="max-width:640px">
        <h2 style="margin-top:0">📁 Google Drive</h2>
        <p>${raiz ? html`Carpeta: <a href="${urlCarpeta(raiz)}" target="_blank" rel="noopener">Tu Moto Taller · Clientes</a>. ` : "La carpeta se crea en la primera sincronización. "}Hay una carpeta por mes y, dentro, una carpeta por servicio con el nombre del cliente (fotos, videos y hojas de servicio).</p>
        <p class="suave">Archivos pendientes de copiar: ${pend?.n ?? 0}. Se copian solos cada 15 minutos.</p>
        <form method="post" action="/google/sincronizar" class="acciones"><button class="sec">Sincronizar ahora</button></form>
      </div>` : ""}`,
  });
}

export async function conectarGoogle(c: Ctx): Promise<Response> {
  if (c.usuario.rol !== "admin") return prohibido();
  if (!googleConfigurado(c.env)) return redirigir(conMensaje("/google", "Primero guarda GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET en Cloudflare.", "err"));
  const estado = crypto.randomUUID();
  return redirigir(urlAutorizacion(c.env, c.url.origin, estado), {
    "Set-Cookie": `${COOKIE_ESTADO}=${estado}; Path=/google; HttpOnly; Secure; SameSite=Lax; Max-Age=600`,
  });
}

export async function callbackGoogle(c: Ctx): Promise<Response> {
  if (c.usuario.rol !== "admin") return prohibido();
  const p = c.url.searchParams;
  const cookie = (c.req.headers.get("Cookie") ?? "").match(new RegExp(`${COOKIE_ESTADO}=([^;]+)`))?.[1];
  const borrar = { "Set-Cookie": `${COOKIE_ESTADO}=; Path=/google; Max-Age=0` };
  if (p.get("error")) return redirigir(conMensaje("/google", "No se dio el permiso en Google.", "err"), borrar);
  if (!cookie || cookie !== p.get("state") || !p.get("code")) return redirigir(conMensaje("/google", "La conexión expiró. Vuelve a intentarlo.", "err"), borrar);
  try {
    const cx = await canjearCodigo(c.env, c.url.origin, p.get("code")!);
    await registrar(c.env, c.usuario, "conectó Google (Calendar y Drive)", { detalle: cx.correo });
    c.espera(sincronizarDrive(c.env));
    return redirigir(conMensaje("/google", "Google conectado. La carpeta de Drive se está creando."), borrar);
  } catch (e) {
    return redirigir(conMensaje("/google", `No se pudo conectar: ${e instanceof Error ? e.message : e}`, "err"), borrar);
  }
}

export async function desconectarGoogle(c: Ctx): Promise<Response> {
  if (c.usuario.rol !== "admin") return prohibido();
  await c.env.DB.prepare("DELETE FROM config WHERE clave = 'google'").run();
  await registrar(c.env, c.usuario, "desconectó Google");
  return redirigir(conMensaje("/google", "Google desconectado."));
}

export async function elegirCalendario(c: Ctx): Promise<Response> {
  if (c.usuario.rol !== "admin") return prohibido();
  const f = await formulario(c.req);
  if (f.calendario) await guardarConfig(c.env, "calendario", f.calendario);
  return redirigir(conMensaje("/google", "Calendario guardado."));
}

export async function sincronizarAhora(c: Ctx): Promise<Response> {
  if (c.usuario.rol !== "admin") return prohibido();
  try {
    const r = await sincronizarDrive(c.env, 8);
    return redirigir(conMensaje("/google", `Listo: ${r.carpetas} carpeta(s) y ${r.archivos} archivo(s) copiados. Pendientes: ${r.pendientes}.`));
  } catch (e) {
    return redirigir(conMensaje("/google", `No se pudo sincronizar: ${e instanceof Error ? e.message : e}`, "err"));
  }
}

// ---------- Citas del Calendar contra motos que entran ----------

const normalizar = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** Para comparar nombres: sin acentos y con z = s (González / Gonzales). */
const comoSuena = (t: string) => normalizar(t).replace(/z/g, "s");

export interface Cita { evento: Evento; hora: string; titulo: string; servicio: { id: number; cliente: string } | null }

/** Compara las citas del día con los servicios que entraron ese día (por teléfono o por nombre). */
export async function citasDelDia(env: Env, dia: string): Promise<Cita[]> {
  const eventos = await eventosDelDia(env, dia);
  const ids = eventos.map((e) => e.id);
  const marcas = ids.map(() => "?").join(",") || "''";
  const { results: servicios } = await env.DB.prepare(
    `SELECT s.id, s.cita_id, cl.nombre AS cliente, cl.telefono, cl.telefono2 FROM servicios s JOIN clientes cl ON cl.id = s.cliente_id
     WHERE substr(coalesce(s.entrada, ''), 1, 10) = ? OR s.cita_id IN (${marcas})`,
  ).bind(dia, ...ids).all<ServicioDia>();
  // Una cita que no llegó se oculta solo ese día (si se recorre a otro día, vuelve a aparecer).
  const { results: descartadas } = await env.DB.prepare(`SELECT evento_id FROM citas_descartadas WHERE evento_id IN (${marcas}) AND (dia IS NULL OR dia = ?)`)
    .bind(...ids, dia).all<{ evento_id: string }>();
  const fuera = new Set(descartadas.map((d) => d.evento_id));
  return emparejar(eventos.filter((e) => !fuera.has(e.id)), servicios);
}

type ServicioDia = { id: number; cita_id?: string | null; cliente: string; telefono: string | null; telefono2: string | null };

/** Empareja cada cita con una moto que entró ese día: por teléfono (10 dígitos) o por nombre y apellido. */
export function emparejar(eventos: Evento[], servicios: ServicioDia[]): Cita[] {
  return eventos.map((e) => {
    const texto = comoSuena([e.summary, e.description, e.location].filter(Boolean).join(" "));
    const digitos = texto.replace(/\D/g, " ");
    const s = servicios.find((sv) => sv.cita_id === e.id) ?? servicios.find((sv) => {
      const tels = [sv.telefono, sv.telefono2].map((t) => (t ?? "").replace(/\D/g, "").slice(-10)).filter((t) => t.length === 10);
      if (tels.some((t) => digitos.replace(/\s/g, "").includes(t))) return true;
      const partes = comoSuena(sv.cliente).split(/\s+/).filter((x) => x.length > 2);
      return partes.length > 0 && partes.slice(0, 2).every((x) => new RegExp(`\\b${x}\\b`).test(texto));
    });
    const hora = e.start.dateTime ? e.start.dateTime.slice(11, 16) : "";
    return { evento: e, hora, titulo: e.summary ?? "(sin título)", servicio: s ? { id: s.id, cliente: s.cliente } : null };
  });
}

export interface DatosCita { nombre: string; telefono: string; moto: string; motivo: string }

const sinMarcas = (t: string) => t.replace(/\*+/g, "").replace(/\s+/g, " ").trim();
const tel10 = (t: string) => {
  const d = t.replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : "";
};

/** Saca nombre, teléfono, moto y motivo del título y la descripción de una cita del Calendar (lo que se pueda). */
export function datosDeCita(e: Pick<Evento, "summary" | "description">): DatosCita {
  const titulo = sinMarcas(e.summary ?? "");
  const lineas = (e.description ?? "").split(/\n+/).map(sinMarcas).filter(Boolean);
  const campo = (re: RegExp) => {
    for (const l of lineas) {
      const m = l.replace(/^[-•·\s]+/, "").match(re);
      if (m) return m[m.length - 1].trim();
    }
    return "";
  };
  let nombre = campo(/^(cliente|nombre)\s*:\s*(.+)$/i);
  let telefono = tel10(campo(/^(tel[eé]fono|contacto|celular|whatsapp)\s*:\s*(.+)$/i));
  let moto = campo(/^(veh[ií]culo|modelo|moto(cicleta)?)\s*:\s*(.+)$/i);
  const motivo = lineas
    .map((l) => l.replace(/^[-•·\s]+/, "").match(/^(actividad|servicios?|motivo|fallas?( reportadas?)?|detalles|descripci[oó]n|notas?)\s*:\s*(.+)$/i)?.[3])
    .filter(Boolean)
    .join(". ");

  // "Fabian (5951614939)" → nombre y teléfono
  const paren = nombre.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
  if (paren) {
    nombre = paren[1].trim();
    if (!telefono) telefono = tel10(paren[2]);
  }
  // Lo que falte, del título: "Servicio completo - Fabian (Hunk 160r)", "Cita: Erick Mata - Dominar 400"
  const sinPrefijo = titulo.replace(/^(cita|servicio|evento)\s*:\s*/i, "");
  const parTitulo = sinPrefijo.match(/\(([^)]*)\)/);
  if (parTitulo) {
    if (/^[\d\s+()-]{10,}$/.test(parTitulo[1])) telefono ||= tel10(parTitulo[1]);
    else moto ||= parTitulo[1].trim();
  }
  const partes = sinPrefijo.replace(/\([^)]*\)/g, "").split(/\s+[-–]\s+/).map((x) => x.trim()).filter(Boolean);
  const esTrabajo = (x: string) => /servicio|cita|revisi|manten|reparaci|complet|b[aá]sico|afinaci|cambio|lavado/i.test(x);
  nombre ||= partes.find((x) => !/\d/.test(x) && !esTrabajo(x)) ?? "";
  moto ||= partes.find((x) => /\d/.test(x) && !esTrabajo(x) && x !== nombre) ?? "";
  telefono ||= tel10((titulo + " " + lineas.join(" ")).match(/(\+?52[\s-]?)?(\d[\d\s-]{8,}\d)/)?.[0] ?? "");
  return { nombre, telefono, moto, motivo: motivo || titulo };
}

/** GET /citas?dia=AAAA-MM-DD */
export async function paginaCitas(c: Ctx): Promise<Response> {
  const hoy = ahoraLocal().slice(0, 10);
  const dia = /^\d{4}-\d{2}-\d{2}$/.test(c.url.searchParams.get("dia") ?? "") ? c.url.searchParams.get("dia")! : hoy;
  const conexion = await leerConfig<ConexionGoogle>(c.env, "google");
  let citas: Cita[] = [];
  let error = "";
  if (conexion) {
    try {
      citas = await citasDelDia(c.env, dia);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }
  const mover = (n: number) => {
    const d = new Date(`${dia}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const ahora = ahoraLocal().slice(11, 16);
  const faltan = citas.filter((x) => !x.servicio);
  const editar = puedeEditarCitas(conexion);
  return pagina({
    titulo: "Citas",
    usuario: c.usuario,
    activo: "citas",
    cuerpo: html`<h1>Citas del ${fechaLocal(dia, false)}${dia === hoy ? " (hoy)" : ""}</h1>
      <div class="acciones" style="margin-top:0"><a class="btn sec" href="/citas?dia=${mover(-1)}">← Día anterior</a>${dia !== hoy ? html`<a class="btn sec" href="/citas">Hoy</a>` : ""}<a class="btn sec" href="/citas?dia=${mover(1)}">Día siguiente →</a></div>
      ${!conexion ? html`<div class="panel"><p>Para ver las citas hay que conectar Google${c.usuario.rol === "admin" ? html`: <a href="/google">Conectar Google</a>` : " (lo hace un admin)"}.</p></div>` : ""}
      ${error ? html`<div class="panel"><p>No se pudo leer el Calendar: ${error}</p></div>` : ""}
      ${aviso(c.url.searchParams.get("err"))}${aviso(c.url.searchParams.get("ok"), true)}
      ${conexion && !editar ? html`<div class="panel"><p>Para poder <strong>recorrer citas</strong> desde aquí, ${c.usuario.rol === "admin" ? html`vuelve a conectar Google una vez: <a href="/google/conectar">Volver a conectar</a> (y acepta el permiso nuevo del Calendar).` : "un admin tiene que volver a conectar Google."}</p></div>` : ""}
      ${conexion && !error ? html`
      <p class="suave">${citas.length} cita(s) en el Calendar · ${citas.length - faltan.length} ya registrada(s) en la app · ${faltan.length} sin registrar.</p>
      <div class="panel tabla"><table><tbody>
        ${citas.length === 0 ? html`<tr><td class="suave">No hay citas en el Calendar para este día.</td></tr>` : ""}
        ${citas.map((x) => html`<tr>
          <td style="white-space:nowrap">${x.hora ? horaLocal(x.hora) : "Todo el día"}</td>
          <td>${x.titulo}${x.evento.description ? html`<div class="suave" style="font-size:13px;white-space:pre-wrap">${x.evento.description.slice(0, 200)}</div>` : ""}</td>
          <td style="white-space:nowrap">${x.servicio
            ? html`<a href="/servicios/${x.servicio.id}">✅ Ya llegó (#${x.servicio.id})</a>`
            : html`<span class="${dia < hoy || (dia === hoy && x.hora && x.hora < ahora) ? "tarde" : "suave"}">${dia < hoy || (dia === hoy && x.hora && x.hora < ahora) ? "⚠️ No se registró" : "Pendiente"}</span>
              <a class="btn sec" style="margin-left:6px;padding:4px 8px;font-size:13px" href="/servicios/nuevo?cita=${encodeURIComponent(x.evento.id)}">Recibir moto</a>
              ${editar ? html`<details style="margin-top:6px"><summary class="suave" style="cursor:pointer;font-size:13px">Recorrer cita</summary>
                <form method="post" action="/citas/recorrer" class="acciones" style="margin:6px 0 0;flex-wrap:wrap">
                  <input type="hidden" name="evento" value="${x.evento.id}"><input type="hidden" name="volver" value="${dia}">
                  <input type="date" name="dia" value="${mover(1)}" required aria-label="Nuevo día" style="max-width:160px">
                  <input type="time" name="hora" value="${x.hora}" aria-label="Nueva hora (opcional)" style="max-width:120px">
                  <button class="sec" style="padding:4px 10px;font-size:13px">Mover</button>
                </form></details>` : ""}`}</td>
        </tr>`)}
      </tbody></table></div>
      <p class="suave" style="font-size:13px">Una cita cuenta como registrada si entró una moto ese día cuyo cliente coincide por teléfono o por nombre con la cita.</p>` : ""}`,
  });
}

/** POST /citas/recorrer — mueve la cita en el Calendar a otro día/hora (y así deja de avisar hoy). */
export async function recorrerCita(c: Ctx): Promise<Response> {
  const f = await formulario(c.req);
  const volver = `/citas${/^\d{4}-\d{2}-\d{2}$/.test(f.volver ?? "") ? `?dia=${f.volver}` : ""}`;
  if (!f.evento || !/^\d{4}-\d{2}-\d{2}$/.test(f.dia ?? "") || (f.hora && !/^\d{2}:\d{2}$/.test(f.hora))) {
    return redirigir(conMensaje(volver, "Elige el nuevo día.", "err"));
  }
  try {
    const e = await moverEvento(c.env, f.evento, f.dia, f.hora ?? "");
    await c.env.DB.prepare("UPDATE citas_descartadas SET resuelta = 1 WHERE evento_id = ?").bind(f.evento).run();
    await registrar(c.env, c.usuario, `recorrió la cita "${e.summary ?? ""}" al ${fechaLocal(f.dia, false)}${f.hora ? ` ${horaLocal(f.hora)}` : ""}`);
    return redirigir(conMensaje(volver, `Cita movida al ${fechaLocal(f.dia, false)}${f.hora ? `, ${horaLocal(f.hora)}` : ""}.`));
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return redirigir(conMensaje(volver, /403|insufficient/i.test(msg) ? "Falta el permiso para mover citas: vuelve a conectar Google." : `No se pudo mover: ${msg.slice(0, 160)}`, "err"));
  }
}

/** POST /citas/descartar: el cliente no llegó; la cita sale de "Por recibir" y pasa a "Recontacto". */
export async function descartarCita(c: Ctx): Promise<Response> {
  const f = await formulario(c.req);
  if (!f.evento || !/^[A-Za-z0-9_-]{1,200}$/.test(f.evento)) return redirigir(conMensaje("/", "No se encontró la cita.", "err"));
  let d: DatosCita = { nombre: "", telefono: "", moto: "", motivo: "" };
  let dia = ahoraLocal().slice(0, 10);
  try {
    const e = await eventoPorId(c.env, f.evento);
    d = datosDeCita(e);
    dia = (e.start.dateTime ?? e.start.date ?? dia).slice(0, 10);
  } catch {
    /* sin Google: se guarda solo el título */
  }
  const titulo = (f.titulo ?? "").slice(0, 200);
  await c.env.DB.prepare(
    `INSERT INTO citas_descartadas (evento_id, usuario_id, titulo, dia, nombre, telefono, moto, resuelta) VALUES (?, ?, ?, ?, ?, ?, ?, 0)
     ON CONFLICT(evento_id) DO UPDATE SET resuelta = 0`,
  ).bind(f.evento, c.usuario.id, titulo, dia, d.nombre || null, d.telefono || null, d.moto || null).run();
  await registrar(c.env, c.usuario, `pasó a Recontacto la cita "${titulo.slice(0, 120)}" (no llegó)`);
  return redirigir(conMensaje("/", "La cita pasó a Recontacto."));
}

/** POST /citas/recontacto/listo: ya se le contactó (o reagendó); sale de "Recontacto". */
export async function recontactoListo(c: Ctx): Promise<Response> {
  const f = await formulario(c.req);
  const r = await c.env.DB.prepare("UPDATE citas_descartadas SET resuelta = 1 WHERE evento_id = ?").bind(f.evento ?? "").run();
  if (r.meta.changes) await registrar(c.env, c.usuario, `quitó de Recontacto la cita "${(f.titulo ?? "").slice(0, 120)}"`);
  return redirigir(conMensaje("/", "Listo, salió de Recontacto."));
}

export type Recontacto = { evento_id: string; titulo: string | null; dia: string | null; nombre: string | null; telefono: string | null; moto: string | null };

/** Citas que no llegaron y siguen pendientes de recontactar. */
export async function pendientesRecontacto(env: Env): Promise<Recontacto[]> {
  const { results } = await env.DB.prepare(
    "SELECT evento_id, titulo, dia, nombre, telefono, moto FROM citas_descartadas WHERE resuelta = 0 ORDER BY coalesce(dia, creado) DESC LIMIT 100",
  ).all<Recontacto>();
  // Las que se marcaron antes de existir esta etapa no guardaron datos: se completan desde Calendar.
  for (const r of results.filter((x) => !x.titulo).slice(0, 5)) {
    try {
      const e = await eventoPorId(env, r.evento_id);
      const d = datosDeCita(e);
      r.titulo = e.summary ?? null;
      r.dia = (e.start.dateTime ?? e.start.date ?? "").slice(0, 10) || null;
      r.nombre = d.nombre || null;
      r.telefono = d.telefono || null;
      r.moto = d.moto || null;
      await env.DB.prepare("UPDATE citas_descartadas SET titulo = ?, dia = ?, nombre = ?, telefono = ?, moto = ? WHERE evento_id = ?")
        .bind(r.titulo, r.dia, r.nombre, r.telefono, r.moto, r.evento_id).run();
    } catch {
      /* sin Google o la cita ya no existe */
    }
  }
  return results;
}

/** Mensaje de recontacto con el tono de la casa (tuteo, cercano, pregunta por el día). */
export function mensajeRecontacto(r: Pick<Recontacto, "nombre" | "moto">): string {
  const nombre = (r.nombre ?? "").split(/\s+/)[0];
  return [
    `¡Qué onda${nombre ? `, ${nombre}` : ""}! 🏍️ Te esperábamos en Tu Moto Custom${r.moto ? ` con tu ${r.moto}` : ""}.`,
    "¿Qué día te acomoda más para traerla? Con cita te queda el mismo día y te mandamos fotos y videos del proceso.",
    "Aquí seguimos a tus órdenes, amigo :)",
  ].join("\n");
}

/** Suma minutos a una hora "HH:MM". */
export function masMinutos(hhmm: string, min: number): string {
  const [h, m] = hhmm.split(":").map(Number);
  const t = h * 60 + m + min;
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

/** Citas que ya debieron llegar (30 min de tolerancia; las de todo el día cuentan desde las 9:00) y no están registradas. */
export function citasAtrasadas(citas: Cita[], ahora: string): Cita[] {
  return citas.filter((x) => !x.servicio && masMinutos(x.hora || "09:00", 30) <= ahora);
}

/**
 * "manana" (8:45): resumen de las citas del día.
 * "pendientes" (cada 30 min desde las 9:30 hasta el cierre): avisa de las citas que ya debieron llegar y no están en la app.
 */
export async function avisoCitas(env: Env, momento: "manana" | "pendientes"): Promise<void> {
  if (!(await leerConfig<ConexionGoogle>(env, "google"))) return;
  const ahoraTxt = ahoraLocal();
  const hoy = ahoraTxt.slice(0, 10);
  const ahora = ahoraTxt.slice(11, 16);
  if (momento === "pendientes") {
    const dia = new Date(`${hoy}T12:00:00Z`).getUTCDay(); // 0 = domingo
    const cierre = dia === 6 ? "15:00" : "19:00";
    if (dia === 0 || ahora < "09:30" || ahora > cierre) return;
  }
  const citas = await citasDelDia(env, hoy);
  const para = await destinatarios(env, { soloAdmins: true });
  if (momento === "manana") {
    if (!citas.length) return;
    await notificar(env, para, {
      titulo: `📅 Hoy hay ${citas.length} cita${citas.length === 1 ? "" : "s"}`,
      cuerpo: citas.slice(0, 6).map((x) => `${x.hora ? horaLocal(x.hora) : "—"} ${x.titulo}`).join("\n"),
      url: "/citas",
    });
    return;
  }
  const faltan = citasAtrasadas(citas, ahora);
  if (!faltan.length) return;
  await notificar(env, para, {
    titulo: `⚠️ ${faltan.length} cita${faltan.length === 1 ? "" : "s"} de hoy sin registrar en la app`,
    cuerpo: faltan.slice(0, 6).map((x) => `${x.hora ? horaLocal(x.hora) : "Todo el día"} ${x.titulo}`).join("\n") + "\n¿Ya llegó? Regístrala con Recibir moto. ¿Se movió? Recórrela en Citas.",
    url: faltan.length === 1 ? `/servicios/nuevo?cita=${encodeURIComponent(faltan[0].evento.id)}` : "/citas",
  });
}

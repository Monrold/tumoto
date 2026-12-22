import { citasAtrasadas, citasDelDia, datosDeCita, mensajeRecontacto, pendientesRecontacto, type Cita, type DatosCita, type Recontacto } from "./google.ts";
import { numeroWhatsApp } from "./compartir.ts";
import { eventoPorId, leerConfig, papeleraDrive } from "../google.ts";
import { ahoraLocal, aviso, fecha, fechaLocal, horaLocal, html, pagina, raw } from "../html.ts";
import { ESTADOS, esEstado, nombreEstado, type Estado } from "../types.ts";
import { campos, conMensaje, formulario, json, noEncontrado, opc, prohibido, redirigir, registrar, type Ctx } from "../util.ts";
import { camposEstado, camposRecepcion, camposRefacciones, camposRepuve, camposTipo, leerRecepcion, leerRefacciones, leerRepuve, refacciones } from "../formato.ts";
import { destinatarios, notificar } from "../push.ts";
import { sincronizarDrive } from "../drive.ts";
import { esVideo, guardarArchivos, MAX_VIDEO, MSG_RECHAZADOS, type Etapa } from "./detalle.ts";
import { buscarClientes, camposMoto, insertarMoto, nombreMoto, type Cliente, type Moto } from "./clientes.ts";

interface TarjetaFila {
  id: number; motivo: string; estado: Estado; creado: string; actualizado: string; fecha_promesa: string | null; hora_promesa: string | null; entrada: string | null;
  cliente: string; marca: string | null; modelo: string | null; anio: string | null; mecanico: string | null; mecanico_id: number | null;
  nfotos: number; nobs: number;
}

/** "Entrega 15-dic, 5:00 p.m." en rojo si ya pasó y la moto no se ha entregado. */
function promesa(s: { estado: string; fecha_promesa: string | null; hora_promesa: string | null }) {
  if (!s.fecha_promesa || s.estado === "entregada") return "";
  const cuando = `${s.fecha_promesa}T${s.hora_promesa ?? "23:59"}`;
  const tarde = cuando < ahoraLocal();
  return html`<span class="${tarde ? "tarde" : ""}">Entrega ${fechaLocal(s.fecha_promesa, false)}${s.hora_promesa ? `, ${horaLocal(s.hora_promesa)}` : ""}</span>`;
}

function diasEnTaller(creado: string): string {
  const d = Math.floor((Date.now() - new Date(creado.replace(" ", "T") + "Z").getTime()) / 864e5);
  return d <= 0 ? "hoy" : d === 1 ? "1 día" : `${d} días`;
}

export async function tablero(c: Ctx): Promise<Response> {
  const mios = c.url.searchParams.get("mios") === "1";
  const { results } = await c.env.DB.prepare(
    `SELECT s.id, s.motivo, s.estado, s.creado, s.actualizado, s.fecha_promesa, s.hora_promesa, s.entrada, s.mecanico_id,
       cl.nombre AS cliente, m.marca, m.modelo, m.anio, u.nombre AS mecanico,
       (SELECT COUNT(*) FROM fotos f WHERE f.servicio_id = s.id) AS nfotos,
       (SELECT COUNT(*) FROM observaciones o WHERE o.servicio_id = s.id) AS nobs
     FROM servicios s JOIN clientes cl ON cl.id = s.cliente_id JOIN motos m ON m.id = s.moto_id
     LEFT JOIN usuarios u ON u.id = s.mecanico_id
     WHERE (s.estado != 'entregada' OR s.entregado > datetime('now', '-14 days'))
       AND (?1 = 0 OR s.mecanico_id = ?2)
     ORDER BY s.actualizado DESC`,
  )
    .bind(mios ? 1 : 0, c.usuario.id)
    .all<TarjetaFila>();

  // Columna "Por recibir": citas de hoy en el Calendar que todavía no llegan (si Google está conectado).
  let porRecibir: Cita[] | null = null;
  if (await leerConfig(c.env, "google")) {
    try {
      porRecibir = (await citasDelDia(c.env, ahoraLocal().slice(0, 10))).filter((x) => !x.servicio);
    } catch {
      porRecibir = null;
    }
  }
  const atrasadas = new Set(porRecibir ? citasAtrasadas(porRecibir, ahoraLocal().slice(11, 16)).map((x) => x.evento.id) : []);
  const columnaCitas = porRecibir
    ? html`<section class="col col-citas" aria-label="Por recibir (citas de hoy)">
      <h3><span>📅 Por recibir</span><span class="suave">${porRecibir.length}</span></h3>
      <div class="lista">
        ${porRecibir.length === 0 ? html`<div class="vacia">No hay citas pendientes hoy</div>` : ""}
        ${porRecibir.map((x) => html`<div class="tarjeta cita">
          <div class="t1">${x.hora ? horaLocal(x.hora) : "Todo el día"} · ${x.titulo}</div>
          ${atrasadas.has(x.evento.id) ? html`<div class="t3"><span class="tarde">⚠️ Ya debió llegar</span></div>` : ""}
          <div class="acciones" style="margin:8px 0 0;gap:6px">
            <a class="btn" style="padding:4px 10px;font-size:13px" href="/servicios/nuevo?cita=${encodeURIComponent(x.evento.id)}">Recibir moto</a>
            <a class="btn sec" style="padding:4px 10px;font-size:13px" href="/citas">Recorrer</a>
            <form method="post" action="/citas/descartar" style="margin:0" onsubmit="return confirm('¿El cliente no llegó? La cita pasa a Recontacto.')">
              <input type="hidden" name="evento" value="${x.evento.id}"><input type="hidden" name="titulo" value="${x.titulo}">
              <button class="sec" style="padding:4px 10px;font-size:13px">No llegó</button>
            </form>
          </div>
        </div>`)}
      </div>
    </section>`
    : "";

  // Columna "Recontacto": citas que no llegaron, para volver a escribirles.
  const recontacto: Recontacto[] = await pendientesRecontacto(c.env).catch(() => []);
  const columnaRecontacto = recontacto.length || porRecibir
    ? html`<section class="col col-recontacto" aria-label="Recontacto (no llegaron)">
      <h3><span>📞 Recontacto</span><span class="suave">${recontacto.length}</span></h3>
      <div class="lista">
        ${recontacto.length === 0 ? html`<div class="vacia">Nadie pendiente de recontactar</div>` : ""}
        ${recontacto.map((r) => {
          const tel = numeroWhatsApp(r.telefono);
          return html`<div class="tarjeta cita">
          <div class="t1">${r.titulo ?? r.nombre ?? "Cita"}</div>
          <div class="t3"><span class="suave">No llegó${r.dia ? ` el ${fechaLocal(r.dia, false)}` : ""}${r.telefono ? ` · ${r.telefono}` : ""}</span></div>
          <div class="acciones" style="margin:8px 0 0;gap:6px">
            ${tel ? html`<a class="btn" style="padding:4px 10px;font-size:13px" target="_blank" rel="noopener" href="https://wa.me/${tel}?text=${encodeURIComponent(mensajeRecontacto(r))}">💬 WhatsApp</a>` : ""}
            <a class="btn sec" style="padding:4px 10px;font-size:13px" href="/servicios/nuevo?cita=${encodeURIComponent(r.evento_id)}">Recibir moto</a>
            <form method="post" action="/citas/recontacto/listo" style="margin:0">
              <input type="hidden" name="evento" value="${r.evento_id}"><input type="hidden" name="titulo" value="${r.titulo ?? ""}">
              <button class="sec" style="padding:4px 10px;font-size:13px" title="Ya se le contactó o ya reagendó">✓ Listo</button>
            </form>
          </div>
        </div>`;
        })}
      </div>
    </section>`
    : "";

  const opciones = (actual: string) =>
    ESTADOS.map((e) => html`<option value="${e.id}" ${e.id === actual ? "selected" : ""}>${e.nombre}</option>`);

  const columnas = ESTADOS.map((e) => {
    const tarjetas = results.filter((s) => s.estado === e.id);
    return html`<section class="col" data-estado="${e.id}" aria-label="${e.nombre}">
      <h3><span>${e.nombre}</span><span class="suave">${tarjetas.length}</span></h3>
      <div class="lista">
        ${tarjetas.length === 0 ? html`<div class="vacia">Sin motos aquí</div>` : ""}
        ${tarjetas.map((s) => html`<a class="tarjeta" href="/servicios/${s.id}" draggable="true" data-id="${s.id}">
          <div class="t1">${nombreMoto(s)}</div>
          <div class="t2">${s.cliente}</div>
          <div class="t2">${s.motivo.length > 80 ? s.motivo.slice(0, 80) + "…" : s.motivo}</div>
          <div class="t3"><span>#${s.id} · ${s.mecanico ?? "Sin mecánico"}</span><span>${diasEnTaller(s.creado)}</span></div>
          <div class="t3"><span>Entró ${fechaLocal(s.entrada) || fecha(s.creado)}</span>${promesa(s)}</div>
          ${s.nfotos || s.nobs ? html`<div class="t3"><span>${[s.nfotos ? `${s.nfotos} archivo${s.nfotos === 1 ? "" : "s"}` : "", s.nobs ? `${s.nobs} obs.` : ""].filter(Boolean).join(" · ")}</span></div>` : ""}
          <select class="movil" aria-label="Mover servicio #${s.id}" data-id="${s.id}">${opciones(s.estado)}</select>
        </a>`)}
      </div>
    </section>`;
  });

  return pagina({
    titulo: "Tablero",
    usuario: c.usuario,
    activo: "tablero",
    ancho: true,
    cuerpo: html`<div class="acciones" style="margin:0 0 14px">
        <h1 style="margin:0;flex:1">Tablero del taller</h1>
        <a class="btn sec" href="${mios ? "/" : "/?mios=1"}">${mios ? "Ver todos" : "Solo los míos"}</a>
        <a class="btn" href="/servicios/nuevo">Recibir moto</a>
      </div>
      ${aviso(c.url.searchParams.get("ok"), true)}
      <div id="error-tablero"></div>
      <div class="tablero">${columnaCitas}${columnaRecontacto}${columnas}</div>
      <script>${raw(JS_TABLERO)}</script>`,
  });
}

const JS_TABLERO = `
(function(){
  var arrastrada = null;
  function mover(id, estado){
    return fetch('/api/servicios/' + id + '/estado', {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({estado: estado})
    }).then(function(r){ if(!r.ok) throw new Error(); location.reload(); })
      .catch(function(){
        document.getElementById('error-tablero').innerHTML = '<div class="aviso" role="alert">No se pudo mover la tarjeta. Revisa tu conexión y vuelve a intentar.</div>';
      });
  }
  document.querySelectorAll('.tarjeta[draggable]').forEach(function(t){
    t.addEventListener('dragstart', function(e){ arrastrada = t; t.classList.add('arrastrando'); e.dataTransfer.setData('text/plain', t.dataset.id); });
    t.addEventListener('dragend', function(){ t.classList.remove('arrastrando'); });
  });
  document.querySelectorAll('.col[data-estado]').forEach(function(col){
    col.addEventListener('dragover', function(e){ e.preventDefault(); col.classList.add('sobre'); });
    col.addEventListener('dragleave', function(){ col.classList.remove('sobre'); });
    col.addEventListener('drop', function(e){
      e.preventDefault(); col.classList.remove('sobre');
      if(!arrastrada || arrastrada.closest('.col') === col) return;
      col.querySelector('.lista').prepend(arrastrada);
      mover(arrastrada.dataset.id, col.dataset.estado);
    });
  });
  document.querySelectorAll('select.movil').forEach(function(s){
    s.addEventListener('click', function(e){ e.preventDefault(); e.stopPropagation(); });
    s.addEventListener('change', function(){ mover(s.dataset.id, s.value); });
  });
})();
`;

async function mecanicosActivos(c: Ctx) {
  const { results } = await c.env.DB.prepare("SELECT id, nombre FROM usuarios WHERE activo = 1 ORDER BY nombre").all<{ id: number; nombre: string }>();
  return results;
}

function camposHorario(v: { entrada?: string | null; fecha_promesa?: string | null; hora_promesa?: string | null; salida?: string | null } = {}, conSalida = false) {
  return html`<div class="fila">
      <div><label for="entrada">Entrada de la moto</label><input id="entrada" name="entrada" type="datetime-local" value="${v.entrada ?? ahoraLocal()}" required></div>
      <div><label for="fecha_promesa">Entrega prometida (día)</label><input id="fecha_promesa" name="fecha_promesa" type="date" value="${v.fecha_promesa ?? ""}"></div>
      <div><label for="hora_promesa">Hora de entrega prometida</label><input id="hora_promesa" name="hora_promesa" type="time" value="${v.hora_promesa ?? ""}"></div>
      ${conSalida ? html`<div><label for="salida">Salida (entregada)</label><input id="salida" name="salida" type="datetime-local" value="${v.salida ?? ""}"></div>` : ""}
    </div>`;
}

function camposServicio(mecanicos: { id: number; nombre: string }[], yo: number) {
  return html`${camposHorario()}
    ${camposTipo()}
    <label for="motivo">¿Qué pide el cliente? / Falla reportada</label>
    <textarea id="motivo" name="motivo" required placeholder="Afinación completa, revisar ruido en motor…"></textarea>
    <div class="fila">
      <div><label for="km">Kilometraje</label><input id="km" name="km" inputmode="numeric"></div>
      <div><label for="presupuesto">Presupuesto / cotización</label><input id="presupuesto" name="presupuesto" placeholder="$"></div>
      <div><label for="mecanico_id">Mecánico</label><select id="mecanico_id" name="mecanico_id">
        <option value="">Sin asignar</option>
        ${mecanicos.map((m) => html`<option value="${m.id}" ${m.id === yo ? "selected" : ""}>${m.nombre}</option>`)}
      </select></div>
    </div>
    <h2>Estado de la moto</h2>
    ${camposEstado()}
    <label style="margin-bottom:6px">Fotos y videos de cómo llega la moto</label>
    ${botonArchivos("fotos-recepcion")}
    <p class="suave" style="font-size:13px;margin:4px 0 0">Puedes elegir varios. Videos de hasta 1 minuto aprox. (95 MB).</p>
    <details class="grupo"><summary style="cursor:pointer"><strong>Cobro desglosado: refacciones y mano de obra</strong> <span class="suave">(opcional: si ya se sabe desde ahora; el importe se puede llenar después)</span></summary>
      ${camposRefacciones([])}
    </details>
    <h2>Estatus de la moto en REPUVE</h2>
    ${camposRepuve({}, false)}
    <p class="suave" style="font-size:13px;margin:4px 0 0">El NIV se anota en los datos de la moto.</p>`;
}

/** Id de la cita del Calendar que viene en ?cita= (si es válido). */
function citaIdUrl(c: Ctx): string | null {
  const id = c.url.searchParams.get("cita");
  return id && /^[A-Za-z0-9_-]{1,200}$/.test(id) ? id : null;
}

/** Si viene ?cita=<id del Calendar>, saca los datos de la cita para prellenar el formulario. */
async function datosCitaUrl(c: Ctx): Promise<DatosCita | null> {
  const id = c.url.searchParams.get("cita");
  if (!id) return null;
  try {
    return datosDeCita(await eventoPorId(c.env, id));
  } catch {
    return null;
  }
}

/** Llena los campos vacíos del formulario con los datos de la cita. */
function prellenar(d: DatosCita | null) {
  if (!d) return "";
  const valores = { nombre: d.nombre, telefono: d.telefono, modelo: d.moto, motivo: d.motivo };
  return html`<p class="aviso ok" role="status">📅 Datos tomados de la cita del Calendar. Revísalos y completa lo que falte.</p>
    <script>${raw(`(function(v){document.addEventListener('DOMContentLoaded',function(){for(var k in v){var el=document.querySelector('#form-recibir [name="'+k+'"]');if(el&&!el.value&&v[k])el.value=v[k];}});})(${JSON.stringify(valores).replace(/</g, "\\u003c")});`)}</script>`;
}

export async function nuevoServicio(c: Ctx): Promise<Response> {
  let clienteId = Number(c.url.searchParams.get("cliente")) || null;
  const mecanicos = await mecanicosActivos(c);
  const err = aviso(c.url.searchParams.get("err"));
  const cita = await datosCitaUrl(c);
  const citaId = citaIdUrl(c);
  const campoCita = citaId ? html`<input type="hidden" name="cita_id" value="${citaId}">` : "";
  // Si el teléfono de la cita ya es de un cliente, vamos directo a ese cliente.
  if (cita?.telefono && !clienteId) {
    const { results } = await c.env.DB.prepare("SELECT id, telefono, telefono2 FROM clientes WHERE telefono IS NOT NULL OR telefono2 IS NOT NULL")
      .all<{ id: number; telefono: string | null; telefono2: string | null }>();
    const t = results.find((r) => [r.telefono, r.telefono2].some((x) => (x ?? "").replace(/\D/g, "").slice(-10) === cita.telefono));
    if (t) clienteId = t.id;
  }

  if (clienteId) {
    const cl = await c.env.DB.prepare("SELECT * FROM clientes WHERE id = ?").bind(clienteId).first<Cliente>();
    if (!cl) return noEncontrado();
    const { results: motos } = await c.env.DB.prepare("SELECT * FROM motos WHERE cliente_id = ? ORDER BY id DESC").bind(clienteId).all<Moto>();
    return pagina({
      titulo: "Recibir moto",
      usuario: c.usuario,
      activo: "tablero",
      cuerpo: html`<p><a href="/servicios/nuevo">← Elegir otro cliente</a></p>
        <h1>Recibir moto de ${cl.nombre}</h1>${err}${prellenar(cita)}
        <form method="post" action="/servicios" class="panel" enctype="multipart/form-data" id="form-recibir">
          <input type="hidden" name="cliente_id" value="${cl.id}">${campoCita}
          <h2 style="margin-top:0">¿Qué moto trae?</h2>
          ${motos.map((m, i) => html`<label style="display:flex;gap:8px;align-items:center;color:var(--txt);font-size:15px">
            <input type="radio" name="moto_id" value="${m.id}" ${i === 0 ? "checked" : ""} style="width:auto">
            ${nombreMoto(m)} <span class="suave">${m.placas ?? ""}</span></label>`)}
          <label style="display:flex;gap:8px;align-items:center;color:var(--txt);font-size:15px">
            <input type="radio" name="moto_id" value="nueva" ${motos.length === 0 ? "checked" : ""} style="width:auto"> Otra moto (llenar abajo)</label>
          <details ${motos.length === 0 ? "open" : ""}><summary class="suave" style="cursor:pointer;margin-top:8px">Datos de la otra moto</summary>${camposMoto()}</details>
          <h2>Servicio</h2>
          ${camposServicio(mecanicos, c.usuario.id)}
          <div class="acciones"><button type="submit">Recibir moto</button><span class="suave" role="status"></span></div>
        </form>
        <script>${raw(JS_ARCHIVOS)}</script>`,
    });
  }

  const q = (c.url.searchParams.get("q") ?? "").trim();
  const encontrados = q ? await buscarClientes(c, q) : [];
  return pagina({
    titulo: "Recibir moto",
    usuario: c.usuario,
    activo: "tablero",
    cuerpo: html`<h1>Recibir moto</h1>${err}${prellenar(cita)}
      <div class="panel">
        <h2 style="margin-top:0">¿Ya vino antes?</h2>
        <form method="get" class="acciones" style="margin:0">
          ${citaId ? html`<input type="hidden" name="cita" value="${citaId}">` : ""}<input name="q" value="${q}" placeholder="Nombre, teléfono o placas" aria-label="Buscar cliente" style="max-width:340px">
          <button class="sec" type="submit">Buscar cliente</button>
        </form>
        ${q && encontrados.length === 0 ? html`<p class="suave">No encontramos a nadie. Dalo de alta abajo.</p>` : ""}
        ${encontrados.map((cl) => html`<p style="margin:10px 0 0"><a href="/servicios/nuevo?cliente=${cl.id}${citaId ? `&cita=${encodeURIComponent(citaId)}` : ""}"><strong>${cl.nombre}</strong></a>
          <span class="suave">${cl.telefono ?? ""} ${cl.motos ? `· ${cl.motos}` : ""}</span></p>`)}
      </div>
      <form method="post" action="/servicios" class="panel" enctype="multipart/form-data" id="form-recibir">
        <h2 style="margin-top:0">Cliente nuevo</h2>
        <input type="hidden" name="moto_id" value="nueva">${campoCita}
        <div class="fila">
          <div><label for="nombre">Nombre</label><input id="nombre" name="nombre" required></div>
          <div><label for="telefono">Teléfono / WhatsApp</label><input id="telefono" name="telefono" type="tel"></div>
          <div><label for="telefono2">Otro celular (opcional)</label><input id="telefono2" name="telefono2" type="tel"></div>
          <div><label for="email">Correo (opcional)</label><input id="email" name="email" type="email"></div>
          <div><label for="direccion">Dirección (opcional)</label><input id="direccion" name="direccion"></div>
        </div>
        <h2>Moto</h2>
        ${camposMoto()}
        <h2>Servicio</h2>
        ${camposServicio(mecanicos, c.usuario.id)}
        <div class="acciones"><button type="submit">Recibir moto</button><span class="suave" role="status"></span></div>
      </form>
      <script>${raw(JS_ARCHIVOS)}</script>`,
  });
}

export async function crearServicio(c: Ctx): Promise<Response> {
  const fd = await c.req.formData();
  const f = campos(fd);
  // Con JavaScript las fotos/videos se suben después, uno por uno; aquí contestamos con JSON.
  const porFetch = c.req.headers.get("X-Requested-With") === "fetch";
  const ir = (url: string, id?: number) => (porFetch ? Response.json({ ir: url, id }) : redirigir(url));
  let clienteId = Number(f.cliente_id) || null;
  const volver = clienteId ? `/servicios/nuevo?cliente=${clienteId}` : "/servicios/nuevo";
  if (!f.motivo) return ir(conMensaje(volver, "Escribe qué pide el cliente.", "err"));

  if (!clienteId) {
    if (!f.nombre) return ir(conMensaje(volver, "Escribe el nombre del cliente.", "err"));
    const r = await c.env.DB.prepare("INSERT INTO clientes (nombre, telefono, telefono2, email, direccion) VALUES (?, ?, ?, ?, ?)")
      .bind(f.nombre, opc(f.telefono), opc(f.telefono2), opc(f.email), opc(f.direccion))
      .run();
    clienteId = Number(r.meta.last_row_id);
    await registrar(c.env, c.usuario, "dio de alta al cliente", { cliente_id: clienteId, detalle: f.nombre });
  } else {
    const existe = await c.env.DB.prepare("SELECT id FROM clientes WHERE id = ?").bind(clienteId).first();
    if (!existe) return noEncontrado();
  }

  let motoId: number;
  if (f.moto_id && f.moto_id !== "nueva") {
    const m = await c.env.DB.prepare("SELECT id FROM motos WHERE id = ? AND cliente_id = ?").bind(Number(f.moto_id), clienteId).first<{ id: number }>();
    if (!m) return ir(conMensaje(volver, "Elige una moto del cliente.", "err"));
    motoId = m.id;
  } else {
    if (!f.marca && !f.modelo) return ir(conMensaje(`/servicios/nuevo?cliente=${clienteId}`, "Escribe al menos la marca o el modelo de la moto.", "err"));
    motoId = await insertarMoto(c, clienteId, f);
  }

  const mecanicoId = Number(f.mecanico_id) || null;
  const rec = leerRecepcion(f);
  const rep = leerRepuve(f);
  const r = await c.env.DB.prepare(
    `INSERT INTO servicios (cliente_id, moto_id, motivo, mecanico_id, km, presupuesto, fecha_promesa, hora_promesa, entrada, creado_por,
       tipo, funcionamiento, gasolina, estetica, repuve_estatus, repuve_fecha, repuve_folio, refacciones_json, cita_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(clienteId, motoId, f.motivo, mecanicoId, opc(f.km), opc(f.presupuesto), opc(f.fecha_promesa), opc(f.hora_promesa), opc(f.entrada) ?? ahoraLocal(), c.usuario.id,
      rec.tipo, rec.funcionamiento, rec.gasolina, rec.estetica, rep.repuve_estatus, rep.repuve_fecha, rep.repuve_folio, leerRefacciones(f),
      f.cita_id && /^[A-Za-z0-9_-]{1,200}$/.test(f.cita_id) ? f.cita_id : null)
    .run();
  const id = Number(r.meta.last_row_id);
  if (f.cita_id) await c.env.DB.prepare("UPDATE citas_descartadas SET resuelta = 1 WHERE evento_id = ?").bind(f.cita_id).run();
  await registrar(c.env, c.usuario, "recibió la moto", { servicio_id: id, cliente_id: clienteId, detalle: f.motivo });
  c.espera(avisarMotoNueva(c, id, mecanicoId));
  c.espera(sincronizarDrive(c.env, 0));
  // Sin JavaScript, las fotos/videos llegan junto con el formulario.
  const archivos = fd.getAll("fotos").filter((v): v is File => typeof v !== "string" && v.size > 0);
  const subidos = archivos.length ? await guardarArchivos(c, { id, cliente_id: clienteId }, archivos, null, "recepcion") : null;
  if (subidos?.rechazadas.length) return ir(conMensaje(`/servicios/${id}`, "Moto recibida. " + MSG_RECHAZADOS(subidos.rechazadas.length), "err"), id);
  return ir(conMensaje(`/servicios/${id}`, "Moto recibida. Ya aparece en el tablero."), id);
}

/**
 * Un solo botón: el celular ofrece tomar foto/video con la cámara o elegir de la galería.
 * Se puede tocar las veces que sea; cada foto se va agregando (y en el detalle se sube al momento).
 */
function botonArchivos(id: string) {
  return html`<div class="subir-archivos">
      <input id="${id}-camara" class="camara" type="file" accept="image/*" capture="environment">
      <input id="${id}" name="fotos" type="file" accept="image/*,video/*" multiple>
      <details class="menu-archivos">
        <summary class="btn">📷 Agregar fotos o videos</summary>
        <div class="menu">
          <label for="${id}-camara">📸 Tomar foto</label>
          <label for="${id}">📎 Adjuntar archivos</label>
        </div>
      </details>
      <span class="suave elegidos">Ningún archivo agregado</span>
    </div>
    <div class="tomadas" aria-live="polite"></div>`;
}

type Archivo = { id: number; nota: string | null; tipo: string; creado: string; usuario_id: number; quien: string | null; etapa: Etapa };

function seccionArchivos(servicio: number, etapa: Etapa, titulo: string, ayuda: string, lista: Archivo[], puedeBorrar: (autor: number) => boolean) {
  const id = `fotos-${etapa}`;
  return html`<h2 id="${id}">${titulo}</h2>
      <div class="panel">
        <form method="post" action="/servicios/${servicio}/fotos" enctype="multipart/form-data" class="form-archivos" data-volver="/servicios/${servicio}" data-ancla="${id}">
          <input type="hidden" name="etapa" value="${etapa}">
          <p class="suave" style="margin:0 0 10px">${ayuda}</p>
          ${botonArchivos(`archivos-${etapa}`)}
          <label for="nota-${etapa}">Nota (opcional)</label>
          <input id="nota-${etapa}" name="nota" placeholder="${etapa === "recepcion" ? "Golpe en el tanque, rayón en la salpicadera…" : "Cambio de aceite, pieza nueva instalada…"}">
          <div class="acciones"><button type="submit" class="sec">Guardar y ver en la galería</button><span class="suave" role="status"></span></div>
        </form>
        <div class="galeria">
          ${lista.length === 0 ? html`<p class="suave">Aún no hay fotos ni videos.</p>` : ""}
          ${lista.map((f) => html`<figure>
            ${esVideo(f.tipo)
              ? html`<video src="/fotos/${f.id}" controls preload="metadata" playsinline></video>`
              : html`<a href="/fotos/${f.id}" target="_blank"><img src="/fotos/${f.id}" alt="${f.nota ?? `Foto del servicio #${servicio}`}" loading="lazy"></a>`}
            <figcaption>${f.nota ? html`${f.nota}<br>` : ""}<span class="suave">${f.quien ?? "—"} · ${fecha(f.creado)}</span>
              ${puedeBorrar(f.usuario_id) ? html`<form method="post" action="/fotos/${f.id}/borrar" style="display:inline" onsubmit="return confirm('¿Borrar este archivo?')"><button class="sec" style="padding:2px 7px;font-size:12px;margin-left:4px">Borrar</button></form>` : ""}
            </figcaption>
          </figure>`)}
        </div>
      </div>`;
}

interface ServicioDetalle {
  id: number; cliente_id: number; moto_id: number; motivo: string; estado: Estado; mecanico_id: number | null; km: string | null;
  presupuesto: string | null; fecha_promesa: string | null; creado: string;
  trabajo_realizado: string | null; refacciones: string | null; total: string | null;
  firma_cliente: string | null; firma_encargado: string | null;
  tipo: string | null; funcionamiento: string | null; gasolina: string | null; estetica: string | null; refacciones_json: string | null;
  repuve_estatus: string | null; repuve_fecha: string | null; repuve_folio: string | null; niv: string | null; actualizado: string; entregado: string | null;
  entrada: string | null; hora_promesa: string | null; salida: string | null;
  cliente: string; telefono: string | null; marca: string | null; modelo: string | null; anio: string | null; placas: string | null; color: string | null;
  mecanico: string | null; recibio: string | null;
}

export async function detalleServicio(c: Ctx): Promise<Response> {
  const id = Number(c.params.id);
  const s = await c.env.DB.prepare(
    `SELECT s.*, cl.nombre AS cliente, cl.telefono, m.marca, m.modelo, m.anio, m.placas, m.color, m.niv,
       u.nombre AS mecanico, r.nombre AS recibio
     FROM servicios s JOIN clientes cl ON cl.id = s.cliente_id JOIN motos m ON m.id = s.moto_id
     LEFT JOIN usuarios u ON u.id = s.mecanico_id LEFT JOIN usuarios r ON r.id = s.creado_por
     WHERE s.id = ?`,
  )
    .bind(id)
    .first<ServicioDetalle>();
  if (!s) return noEncontrado();
  const [mecanicos, movs, obs, fotos, docs] = await Promise.all([
    mecanicosActivos(c),
    c.env.DB.prepare(
      `SELECT b.fecha, b.accion, b.detalle, u.nombre AS quien FROM bitacora b LEFT JOIN usuarios u ON u.id = b.usuario_id
       WHERE b.servicio_id = ? ORDER BY b.id DESC`,
    ).bind(id).all<{ fecha: string; accion: string; detalle: string | null; quien: string | null }>(),
    c.env.DB.prepare(
      "SELECT o.id, o.texto, o.creado, o.usuario_id, u.nombre AS quien FROM observaciones o LEFT JOIN usuarios u ON u.id = o.usuario_id WHERE o.servicio_id = ? ORDER BY o.id DESC",
    ).bind(id).all<{ id: number; texto: string; creado: string; usuario_id: number; quien: string | null }>(),
    c.env.DB.prepare(
      "SELECT f.id, f.nota, f.tipo, f.creado, f.usuario_id, f.etapa, u.nombre AS quien FROM fotos f LEFT JOIN usuarios u ON u.id = f.usuario_id WHERE f.servicio_id = ? ORDER BY f.id DESC",
    ).bind(id).all<Archivo>(),
    c.env.DB.prepare(
      "SELECT d.id, d.nombre, d.creado, u.nombre AS quien FROM documentos d LEFT JOIN usuarios u ON u.id = d.usuario_id WHERE d.servicio_id = ? ORDER BY d.id DESC",
    ).bind(id).all<{ id: number; nombre: string; creado: string; quien: string | null }>(),
  ]);
  const puedeBorrar = (autor: number) => c.usuario.rol === "admin" || c.usuario.id === autor;
  // Si el mecánico asignado ya está desactivado, que siga apareciendo en la lista.
  if (s.mecanico_id && !mecanicos.some((m) => m.id === s.mecanico_id)) mecanicos.push({ id: s.mecanico_id, nombre: s.mecanico ?? "—" });

  return pagina({
    titulo: `Servicio #${s.id}`,
    usuario: c.usuario,
    activo: "tablero",
    cuerpo: html`<p><a href="/">← Tablero</a></p>
      <h1>#${s.id} · ${nombreMoto(s)} <span class="etq">${nombreEstado(s.estado)}</span></h1>
      ${aviso(c.url.searchParams.get("err"))}${aviso(c.url.searchParams.get("ok"), true)}
      <div class="fila" style="gap:16px;align-items:start">
        <div>
          <div class="panel">
            <h2 style="margin-top:0">Cliente y moto</h2>
            <p style="margin:0"><a href="/clientes/${s.cliente_id}"><strong>${s.cliente}</strong></a> ${s.telefono ? html`· <a href="tel:${s.telefono}">${s.telefono}</a>` : ""}</p>
            <p class="suave">${[nombreMoto(s), s.color, s.placas ? `placas ${s.placas}` : ""].filter(Boolean).join(" · ")}</p>
            <p class="suave" style="font-size:13px">Entrada: ${fechaLocal(s.entrada) || fecha(s.creado)} (recibió ${s.recibio ?? "—"})${s.fecha_promesa ? ` · Prometida: ${fechaLocal(s.fecha_promesa, false)}${s.hora_promesa ? `, ${horaLocal(s.hora_promesa)}` : ""}` : ""}${s.salida ? ` · Salida: ${fechaLocal(s.salida)}` : ""}</p>
          </div>
          <div class="panel" id="hoja">
            <h2 style="margin-top:0">Hoja de servicio (PDF)</h2>
            <form method="post" action="/servicios/${s.id}/hoja" target="_blank">
              <label style="display:flex;gap:8px;align-items:center;color:var(--txt);font-size:14px;margin:0 0 10px">
                <input type="checkbox" name="fotos" value="1" checked style="width:auto"> Incluir hasta 6 fotos</label>
              <button type="submit">Generar hoja de servicio</button>
            </form>
            <p class="suave" style="font-size:13px">Sale con el formato oficial del taller usando lo que está guardado. Guarda los cambios antes de generarla.</p>
            <div class="firmas">
              ${(["cliente", "encargado"] as const).map((t) => {
                const tiene = t === "cliente" ? s.firma_cliente : s.firma_encargado;
                return html`<div class="firma-item">
                  <div class="suave" style="font-size:13px">Firma del ${t}</div>
                  ${tiene ? html`<img src="/servicios/${s.id}/firma/${t}?v=${encodeURIComponent(String(tiene).slice(-12))}" alt="Firma del ${t}">` : html`<div class="sin-firma">Sin firmar</div>`}
                  <button type="button" class="sec" data-firmar="${t}">✍️ ${tiene ? "Volver a firmar" : t === "cliente" ? "Firma el cliente" : "Firma el encargado"}</button>
                </div>`;
              })}
            </div>
            ${docs.results.map((d) => html`<p style="margin:6px 0"><a href="/documentos/${d.id}" target="_blank">${d.nombre}</a>
              <span class="suave" style="font-size:13px">· ${d.quien ?? "—"}, ${fecha(d.creado)} · <a href="/documentos/${d.id}?descargar=1">Descargar</a></span></p>`)}
          </div>
        </div>
        <div class="panel">
          <h2 style="margin-top:0">Servicio</h2>
          <form method="post" action="/servicios/${s.id}">
            ${camposRecepcion(s)}
            <label for="motivo">Qué pide el cliente / falla reportada</label>
            <textarea id="motivo" name="motivo" required>${s.motivo}</textarea>
            <div class="fila">
              <div><label for="estado">Estado</label><select id="estado" name="estado">
                ${ESTADOS.map((e) => html`<option value="${e.id}" ${e.id === s.estado ? "selected" : ""}>${e.nombre}</option>`)}</select></div>
              <div><label for="mecanico_id">Mecánico</label><select id="mecanico_id" name="mecanico_id">
                <option value="">Sin asignar</option>
                ${mecanicos.map((m) => html`<option value="${m.id}" ${m.id === s.mecanico_id ? "selected" : ""}>${m.nombre}</option>`)}</select></div>
            </div>
            <div class="fila">
              <div><label for="km">Kilometraje</label><input id="km" name="km" value="${s.km ?? ""}" inputmode="numeric"></div>
            </div>
            ${camposHorario(s, true)}
            <label for="trabajo_realizado">Trabajo realizado</label>
            <textarea id="trabajo_realizado" name="trabajo_realizado" placeholder="Lo que se le hizo a la moto">${s.trabajo_realizado ?? ""}</textarea>
            <label>Cobro desglosado: refacciones y mano de obra</label>
            ${camposRefacciones(refacciones(s.refacciones_json, s.refacciones))}
            <div class="fila">
              <div><label for="presupuesto">Presupuesto</label><input id="presupuesto" name="presupuesto" value="${s.presupuesto ?? ""}"></div>
              <div><label for="total">Total cobrado</label><input id="total" name="total" value="${s.total ?? ""}" placeholder="$"></div>
            </div>
            <fieldset class="grupo"><legend>Estatus de la moto en REPUVE</legend>${camposRepuve(s)}</fieldset>
            <div class="acciones"><button type="submit">Guardar cambios</button></div>
          </form>
        </div>
      </div>

      <h2 id="observaciones">Observaciones del mecánico</h2>
      <div class="panel">
        <form method="post" action="/servicios/${s.id}/observaciones">
          <label for="texto" style="margin-top:0">Nueva observación</label>
          <textarea id="texto" name="texto" required placeholder="Lo que encontraste, lo que recomiendas, lo que falta…"></textarea>
          <div class="acciones"><button type="submit">Guardar observación</button></div>
        </form>
        ${obs.results.map((o) => html`<div style="border-top:1px solid var(--borde);margin-top:14px;padding-top:10px">
          <div class="suave" style="font-size:13px;display:flex;gap:10px;align-items:center">
            <strong style="color:var(--txt)">${o.quien ?? "—"}</strong> ${fecha(o.creado)}
            ${puedeBorrar(o.usuario_id) ? html`<form method="post" action="/observaciones/${o.id}/borrar" style="margin:0 0 0 auto" onsubmit="return confirm('¿Borrar esta observación?')"><button class="sec" style="padding:3px 8px;font-size:12px">Borrar</button></form>` : ""}
          </div>
          <div style="white-space:pre-wrap;margin-top:4px">${o.texto}</div>
        </div>`)}
      </div>

      ${seccionArchivos(s.id, "recepcion", "Fotos y videos: cómo llegó la moto", "Estado de la moto al recibirla.", fotos.results.filter((f) => f.etapa === "recepcion"), puedeBorrar)}
      ${seccionArchivos(s.id, "servicio", "Fotos y videos del servicio realizado", "El trabajo que se le hizo: antes y después, piezas cambiadas, prueba de manejo…", fotos.results.filter((f) => f.etapa !== "recepcion"), puedeBorrar)}
      <div class="panel" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
        <form method="post" action="/servicios/${s.id}/whatsapp" target="_blank" style="margin:0"><button type="submit">💬 Mandar fotos y videos por WhatsApp</button></form>
        <span class="suave" style="font-size:13px">${s.telefono
          ? html`Se abre WhatsApp con el mensaje listo para ${s.telefono} y un enlace privado a sus fotos y videos. Solo toca Enviar.`
          : html`El cliente no tiene teléfono guardado: WhatsApp te dejará elegir el chat. Puedes agregarlo en su expediente.`}</span>
      </div>
      <script>${raw(JS_ARCHIVOS)}</script>
      <div class="pad-firma" id="pad-firma" hidden>
        <div class="pad-caja">
          <p class="pad-titulo"></p>
          <canvas></canvas>
          <p class="suave" style="font-size:13px;margin:6px 0 10px">Firma con el dedo dentro del recuadro blanco. En el celular puedes girarlo para tener más espacio.</p>
          <div class="acciones" style="margin:0">
            <button type="button" class="sec" data-pad="borrar">Borrar</button>
            <button type="button" class="sec" data-pad="cancelar">Cancelar</button>
            <button type="button" data-pad="guardar">Guardar firma</button>
          </div>
        </div>
      </div>
      <script>${raw(JS_FIRMA.replace("__ID__", String(s.id)))}</script>
      ${s.estado === "recibida" && c.usuario.rol === "admin" ? html`<div class="panel" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
        <form method="post" action="/servicios/${s.id}/eliminar" style="margin:0" onsubmit="return confirm('¿Eliminar el servicio #${s.id}? Se borran también sus fotos, videos y hoja. No se puede deshacer.')">
          <button type="submit" class="peligro">🗑️ Eliminar servicio</button></form>
        <span class="suave" style="font-size:13px">Solo mientras está en "Recibida". Úsalo si se registró por error o el cliente no regresó. El cliente y su moto se quedan en el expediente.</span>
      </div>` : ""}

      <h2>Historial</h2>
      <div class="panel tabla"><table><tbody>
        ${movs.results.map((b) => html`<tr><td style="white-space:nowrap" class="suave">${fecha(b.fecha)}</td><td>${b.quien ?? "—"}</td><td>${b.accion}${b.detalle ? html` <span class="suave">· ${b.detalle}</span>` : ""}</td></tr>`)}
      </tbody></table></div>`,
  });
}

/**
 * Fotos y videos: las fotos se comprimen en el celular (lado mayor 1280 px, JPEG 0.72,
 * ~150–300 KB) y todo se sube
 * de uno en uno, para no topar con el límite de 100 MB por envío de Cloudflare.
 * Sirve para el formulario de recibir moto y para la galería del detalle.
 */
/** Recuadro para firmar con el dedo (celular o iPad). Guarda un PNG recortado y la app rehace la hoja. */
const JS_FIRMA = `
(function(){
  var ID = __ID__, pad = document.getElementById('pad-firma'); if (!pad) return;
  var lienzo = pad.querySelector('canvas'), ctx = lienzo.getContext('2d'), tipo = null, trazos = 0, dibujando = false;
  var minX, minY, maxX, maxY, ultimo = null, escala = 1;
  function preparar(){
    escala = window.devicePixelRatio || 1;
    var w = Math.min(window.innerWidth - 40, 900), h = Math.max(180, Math.min(window.innerHeight - 220, 380));
    lienzo.style.width = w + 'px'; lienzo.style.height = h + 'px';
    lienzo.width = Math.round(w * escala); lienzo.height = Math.round(h * escala);
    ctx.setTransform(escala, 0, 0, escala, 0, 0);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#0d2e8c'; ctx.lineWidth = 2.6;
    trazos = 0; minX = minY = Infinity; maxX = maxY = -Infinity;
  }
  function punto(e){ var r = lienzo.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  function marca(p){ minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
  lienzo.addEventListener('pointerdown', function(e){ e.preventDefault(); lienzo.setPointerCapture(e.pointerId); dibujando = true; ultimo = punto(e); marca(ultimo);
    ctx.beginPath(); ctx.arc(ultimo.x, ultimo.y, 1.2, 0, Math.PI * 2); ctx.fillStyle = '#0d2e8c'; ctx.fill(); trazos++; });
  lienzo.addEventListener('pointermove', function(e){ if (!dibujando) return; e.preventDefault(); var p = punto(e);
    ctx.beginPath(); ctx.moveTo(ultimo.x, ultimo.y); ctx.lineTo(p.x, p.y); ctx.stroke(); ultimo = p; marca(p); });
  ['pointerup','pointercancel','pointerleave'].forEach(function(ev){ lienzo.addEventListener(ev, function(){ dibujando = false; }); });
  function abrir(t){ tipo = t; pad.querySelector('.pad-titulo').textContent = t === 'cliente' ? 'Firma del cliente' : 'Firma del encargado';
    pad.hidden = false; document.body.style.overflow = 'hidden'; preparar(); }
  function cerrar(){ pad.hidden = true; document.body.style.overflow = ''; }
  document.querySelectorAll('[data-firmar]').forEach(function(b){ b.addEventListener('click', function(){ abrir(b.getAttribute('data-firmar')); }); });
  pad.querySelector('[data-pad=borrar]').addEventListener('click', preparar);
  pad.querySelector('[data-pad=cancelar]').addEventListener('click', cerrar);
  window.addEventListener('resize', function(){ if (!pad.hidden && !trazos) preparar(); });
  pad.querySelector('[data-pad=guardar]').addEventListener('click', function(){
    var btn = this;
    if (!trazos || maxX - minX < 15) { alert('Primero firma dentro del recuadro.'); return; }
    // Recorta la firma a lo dibujado (con un margen) para que llene bien el recuadro del PDF.
    var m = 3, x = Math.max(0, minX - m), y = Math.max(0, minY - m), w = Math.min(lienzo.width / escala, maxX + m) - x, h = Math.min(lienzo.height / escala, maxY + m) - y;
    var sal = document.createElement('canvas'), k = Math.min(1, 900 / w);
    sal.width = Math.round(w * k * 1.5); sal.height = Math.round(h * k * 1.5);
    var sc = sal.getContext('2d');
    // Fondo del mismo gris que el recuadro de firma de la hoja y JPEG: lo aceptan todos los navegadores y el PDF sin conversiones.
    sc.fillStyle = '#f1efee'; sc.fillRect(0, 0, sal.width, sal.height);
    sc.drawImage(lienzo, x * escala, y * escala, w * escala, h * escala, 0, 0, sal.width, sal.height);
    btn.disabled = true; btn.textContent = 'Guardando…';
    fetch('/servicios/' + ID + '/firma', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tipo: tipo, imagen: sal.toDataURL('image/jpeg', 0.92) }) })
      .then(function(r){ return r.json(); })
      .then(function(d){
        if (!d.ok) throw new Error(d.error || 'error');
        location.href = '/servicios/' + ID + '?ok=' + encodeURIComponent('Firma guardada. La hoja de servicio ya sale firmada.') + '&t=' + Date.now() + '#hoja';
      })
      .catch(function(){ btn.disabled = false; btn.textContent = 'Guardar firma'; alert('No se pudo guardar la firma. Revisa la conexión e inténtalo otra vez.'); });
  });
})();
`;

const JS_ARCHIVOS = `
(function(){
  if (!window.fetch || !window.FormData) return;
  var MAX_VIDEO = ${MAX_VIDEO};
  function reducir(file){
    if (file.type.indexOf('image/') !== 0 || !window.createImageBitmap) return Promise.resolve(file);
    return createImageBitmap(file).then(function(img){
      var max = 1280, k = Math.min(1, max / Math.max(img.width, img.height));
      var cv = document.createElement('canvas'); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      // Si la versión comprimida saliera más pesada, se queda la original.
      return new Promise(function(ok){ cv.toBlob(function(b){ ok(b && b.size < file.size ? b : file); }, 'image/jpeg', 0.72); });
    }).catch(function(){ return file; });
  }
  function nombre(file, b){ return (file.name || 'archivo').replace(/\\.[^.]+$/, '') + (b !== file && b.type === 'image/jpeg' ? '.jpg' : (file.name.match(/\\.[^.]+$/) || [''])[0]); }
  // Sube los archivos uno por uno; regresa cuántos fallaron.
  function subirTodos(url, files, nota, etapa, estado){
    var fallas = 0, i = 0;
    function siguiente(){
      if (i >= files.length) return Promise.resolve(fallas);
      var file = files[i++];
      if (file.type.indexOf('video/') === 0 && file.size > MAX_VIDEO) { fallas++; return siguiente(); }
      estado.textContent = 'Subiendo ' + (file.type.indexOf('video/') === 0 ? 'video' : 'foto') + ' ' + i + ' de ' + files.length + '…';
      return reducir(file).then(function(b){
        var fd = new FormData(); fd.append('fotos', b, nombre(file, b)); fd.append('nota', nota || ''); fd.append('etapa', etapa);
        return fetch(url, { method: 'POST', body: fd, headers: { 'X-Requested-With': 'fetch' } });
      }).then(function(r){ return r.ok ? r.json() : { ok: false }; })
        .then(function(d){ if (!d.ok) fallas++; }, function(){ fallas++; })
        .then(siguiente);
    }
    return siguiente();
  }
  function aviso(url, fallas, okTexto, ancla){
    var u = new URL(url, location.href);
    if (fallas) u.searchParams.set('err', 'No se pudieron subir ' + fallas + ' archivo(s). Los videos deben durar 1 minuto aprox. (máximo 95 MB). Revisa tu conexión y vuelve a intentar.');
    else if (okTexto) u.searchParams.set('ok', okTexto);
    u.hash = ancla || '';
    location.assign(u.toString());
  }

  // Archivos agregados en cada formulario (se juntan aquí; el input se vacía para poder agregar más).
  function cola(form){ return form._cola || (form._cola = []); }
  function contar(form){
    var t = form.querySelector('.elegidos'), n = (form._total || 0);
    t.textContent = n ? n + (n === 1 ? ' archivo agregado' : ' archivos agregados') + ' · toca otra vez para agregar más' : 'Ningún archivo agregado';
  }
  function miniatura(form, file){
    var fig = document.createElement('figure'), cap = document.createElement('figcaption'), el;
    if (file.type.indexOf('video/') === 0) { el = document.createElement('div'); el.className = 'video-min'; el.textContent = '🎥'; }
    else { el = document.createElement('img'); el.src = URL.createObjectURL(file); el.alt = 'Foto agregada'; }
    fig.appendChild(el); fig.appendChild(cap);
    form.querySelector('.tomadas').appendChild(fig);
    return cap;
  }
  // En el detalle, cada archivo se sube en cuanto se agrega, uno tras otro, sin salir de la página.
  function subirAlMomento(form, file, cap){
    form._fila = (form._fila || Promise.resolve()).then(function(){
      if (file.type.indexOf('video/') === 0 && file.size > MAX_VIDEO) throw new Error('grande');
      cap.textContent = 'Subiendo…';
      return reducir(file).then(function(b){
        var fd = new FormData(); fd.append('fotos', b, nombre(file, b));
        fd.append('nota', form.querySelector('[name=nota]').value || ''); fd.append('etapa', form.querySelector('[name=etapa]').value);
        return fetch(form.action, { method: 'POST', body: fd, headers: { 'X-Requested-With': 'fetch' } });
      }).then(function(r){ return r.ok ? r.json() : { ok: false }; })
        .then(function(d){ if (!d.ok) throw new Error(); });
    }).then(function(){ cap.textContent = '✓ Subido'; form._subidas = (form._subidas || 0) + 1; },
            function(e){ cap.textContent = e && e.message === 'grande' ? '⚠️ Video muy pesado' : '⚠️ No se subió'; if (!(e && e.message === 'grande')) cola(form).push(file); });
    return form._fila;
  }
  Array.prototype.forEach.call(document.querySelectorAll('.subir-archivos'), function(caja){
    var form = caja.closest('form');
    var menu = caja.querySelector('details');
    Array.prototype.forEach.call(caja.querySelectorAll('input[type=file]'), function(el){ el.addEventListener('change', function(){
      var inp = this, files = Array.prototype.slice.call(inp.files);
      inp.value = ''; if (menu) menu.open = false;
      files.forEach(function(file){
        var cap = miniatura(form, file);
        form._total = (form._total || 0) + 1;
        if (form.classList.contains('form-archivos')) { cap.textContent = 'En fila…'; subirAlMomento(form, file, cap); }
        else { cola(form).push(file); cap.textContent = 'Lista'; }
      });
      contar(form);
    }); });
  });
  function todos(form){ return cola(form).slice(); }

  // Galerías del detalle (cómo llegó / servicio realizado)
  Array.prototype.forEach.call(document.querySelectorAll('form.form-archivos'), function(galeria){
    galeria.addEventListener('submit', function(e){
      e.preventDefault();
      var btn = galeria.querySelector('button[type=submit]'), estado = galeria.querySelector('[role=status]');
      btn.disabled = true;
      // Primero termina de subir las fotos tomadas; luego lo elegido de la galería (y las que fallaron).
      (galeria._fila || Promise.resolve()).then(function(){
        var files = todos(galeria), antes = galeria._subidas || 0;
        if (!files.length && !antes) { btn.disabled = false; estado.textContent = 'Agrega una foto o video primero.'; return; }
        return subirTodos(galeria.action, files, galeria.querySelector('[name=nota]').value, galeria.querySelector('[name=etapa]').value, estado)
          .then(function(f){ aviso(galeria.dataset.volver, f, (antes + files.length - f) + ' archivo(s) guardado(s).', galeria.dataset.ancla); });
      });
    });
  });

  // Recibir moto: primero se crea el servicio y luego se suben fotos y videos
  var recibir = document.getElementById('form-recibir');
  if (recibir) recibir.addEventListener('submit', function(e){
    var files = todos(recibir);
    if (!files.length) return; // sin archivos, se envía normal
    e.preventDefault();
    var btn = recibir.querySelector('button[type=submit]'), estado = recibir.querySelector('[role=status]');
    btn.disabled = true; estado.textContent = 'Guardando…';
    var fd = new FormData(recibir); fd.delete('fotos');
    fetch(recibir.action, { method: 'POST', body: fd, headers: { 'X-Requested-With': 'fetch' } })
      .then(function(r){ if (!r.ok) throw new Error(); return r.json(); })
      .then(function(d){
        if (!d.id) { location.assign(d.ir); return; }
        return subirTodos('/servicios/' + d.id + '/fotos', files, '', 'recepcion', estado)
          .then(function(f){ aviso(d.ir, f, null, 'fotos-recepcion'); });
      })
      .catch(function(){ btn.disabled = false; estado.textContent = 'No se pudo guardar. Revisa tu conexión y vuelve a intentar.'; });
  });
})();
`;

async function datosAviso(c: Ctx, id: number) {
  return c.env.DB.prepare(
    `SELECT s.id, s.motivo, s.mecanico_id, cl.nombre AS cliente, m.marca, m.modelo FROM servicios s
     JOIN clientes cl ON cl.id = s.cliente_id JOIN motos m ON m.id = s.moto_id WHERE s.id = ?`,
  ).bind(id).first<{ id: number; motivo: string; mecanico_id: number | null; cliente: string; marca: string | null; modelo: string | null }>();
}

async function avisarMotoNueva(c: Ctx, id: number, mecanicoId: number | null) {
  const s = await datosAviso(c, id);
  if (!s) return;
  const para = await destinatarios(c.env, { excepto: c.usuario.id, ademas: [mecanicoId] });
  await notificar(c.env, para, {
    titulo: `🏍️ Llegó una moto: ${nombreMoto(s) || "moto"} #${id}`,
    cuerpo: `${s.cliente} · ${s.motivo}${mecanicoId ? "" : " · sin mecánico asignado"}`,
    url: `/servicios/${id}`,
  });
}

async function avisarAsignacion(c: Ctx, id: number, mecanicoId: number) {
  if (mecanicoId === c.usuario.id) return;
  const s = await datosAviso(c, id);
  if (!s) return;
  await notificar(c.env, [mecanicoId], {
    titulo: `🔧 Te asignaron la ${nombreMoto(s) || "moto"} #${id}`,
    cuerpo: `${s.cliente} · ${s.motivo} (asignó ${c.usuario.nombre})`,
    url: `/servicios/${id}`,
  });
}

async function avisarLista(c: Ctx, id: number) {
  const s = await datosAviso(c, id);
  if (!s) return;
  const para = await destinatarios(c.env, { soloAdmins: true, excepto: c.usuario.id });
  await notificar(c.env, para, {
    titulo: `✅ Lista para entregar: ${nombreMoto(s) || "moto"} #${id}`,
    cuerpo: `${s.cliente} · la marcó ${c.usuario.nombre}`,
    url: `/servicios/${id}`,
  });
}

async function cambiarEstado(c: Ctx, id: number, anterior: string, nuevo: Estado, clienteId: number) {
  await c.env.DB.prepare(
    `UPDATE servicios SET estado = ?1, actualizado = datetime('now'),
       entregado = CASE WHEN ?1 = 'entregada' THEN coalesce(entregado, datetime('now')) ELSE NULL END,
       salida = CASE WHEN ?1 = 'entregada' THEN coalesce(salida, ?3) ELSE salida END
     WHERE id = ?2`,
  ).bind(nuevo, id, ahoraLocal()).run();
  await registrar(c.env, c.usuario, `movió a "${nombreEstado(nuevo)}"`, { servicio_id: id, cliente_id: clienteId, detalle: `antes: ${nombreEstado(anterior)}` });
  if (nuevo === "lista") c.espera(avisarLista(c, id));
}

export async function actualizarServicio(c: Ctx): Promise<Response> {
  const id = Number(c.params.id);
  const s = await c.env.DB.prepare("SELECT * FROM servicios WHERE id = ?").bind(id).first<ServicioDetalle>();
  if (!s) return noEncontrado();
  const f = await formulario(c.req);
  if (!f.motivo) return redirigir(conMensaje(`/servicios/${id}`, "El motivo no puede ir vacío.", "err"));
  const mecanicoId = Number(f.mecanico_id) || null;
  const nuevos = {
    motivo: f.motivo, km: opc(f.km), presupuesto: opc(f.presupuesto), fecha_promesa: opc(f.fecha_promesa),
    hora_promesa: opc(f.hora_promesa), entrada: opc(f.entrada) ?? s.entrada, salida: opc(f.salida),
    trabajo_realizado: opc(f.trabajo_realizado), total: opc(f.total),
    ...leerRecepcion(f), refacciones_json: leerRefacciones(f), ...leerRepuve(f),
  };
  await c.env.DB.prepare(
    `UPDATE servicios SET motivo = ?, mecanico_id = ?, km = ?, presupuesto = ?, fecha_promesa = ?, hora_promesa = ?, entrada = ?, salida = ?,
       trabajo_realizado = ?, total = ?, tipo = ?, funcionamiento = ?, gasolina = ?, estetica = ?,
       refacciones_json = ?, refacciones = NULL, repuve_estatus = ?, repuve_fecha = ?, repuve_folio = ?,
       actualizado = datetime('now') WHERE id = ?`,
  ).bind(nuevos.motivo, mecanicoId, nuevos.km, nuevos.presupuesto, nuevos.fecha_promesa, nuevos.hora_promesa, nuevos.entrada, nuevos.salida, nuevos.trabajo_realizado, nuevos.total,
    nuevos.tipo, nuevos.funcionamiento, nuevos.gasolina, nuevos.estetica, nuevos.refacciones_json,
    nuevos.repuve_estatus, nuevos.repuve_fecha, nuevos.repuve_folio, id).run();
  if (nuevos.fecha_promesa !== s.fecha_promesa || nuevos.hora_promesa !== s.hora_promesa)
    await c.env.DB.prepare("UPDATE servicios SET aviso_tarde = 0 WHERE id = ?").bind(id).run();
  const niv = opc(f.niv)?.toUpperCase() ?? null;
  const moto = await c.env.DB.prepare("SELECT niv FROM motos WHERE id = ?").bind(s.moto_id).first<{ niv: string | null }>();
  if ((moto?.niv ?? null) !== niv) await c.env.DB.prepare("UPDATE motos SET niv = ? WHERE id = ?").bind(niv, s.moto_id).run();

  if (mecanicoId !== s.mecanico_id) {
    const m = mecanicoId ? await c.env.DB.prepare("SELECT nombre FROM usuarios WHERE id = ?").bind(mecanicoId).first<{ nombre: string }>() : null;
    await registrar(c.env, c.usuario, m ? `asignó a ${m.nombre}` : "quitó al mecánico", { servicio_id: id, cliente_id: s.cliente_id });
    if (mecanicoId) c.espera(avisarAsignacion(c, id, mecanicoId));
  }
  const campos = [
    "motivo", "km", "presupuesto", "fecha_promesa", "hora_promesa", "entrada", "salida", "trabajo_realizado", "total", "tipo", "funcionamiento", "gasolina", "estetica",
    "refacciones_json", "repuve_estatus", "repuve_fecha", "repuve_folio",
  ] as const;
  const cambios = campos.filter((k) => (s[k] ?? null) !== nuevos[k]);
  if (cambios.length) {
    const nombres = {
      motivo: "motivo", km: "kilometraje", presupuesto: "presupuesto", fecha_promesa: "fecha prometida", hora_promesa: "hora prometida", entrada: "hora de entrada", salida: "hora de salida",
      trabajo_realizado: "trabajo realizado", total: "total", tipo: "tipo de servicio", funcionamiento: "funcionamiento",
      gasolina: "gasolina", estetica: "descripción estética", refacciones_json: "refacciones", repuve_estatus: "REPUVE",
      repuve_fecha: "fecha REPUVE", repuve_folio: "folio REPUVE",
    };
    await registrar(c.env, c.usuario, "editó el servicio", { servicio_id: id, cliente_id: s.cliente_id, detalle: cambios.map((k) => nombres[k]).join(", ") });
  }
  if (esEstado(f.estado) && f.estado !== s.estado) await cambiarEstado(c, id, s.estado, f.estado, s.cliente_id);
  return redirigir(conMensaje(`/servicios/${id}`, "Cambios guardados."));
}

export async function apiEstado(c: Ctx): Promise<Response> {
  const id = Number(c.params.id);
  let body: { estado?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return json({ error: "JSON inválido" }, 400);
  }
  if (!esEstado(body.estado)) return json({ error: "Estado inválido" }, 400);
  const s = await c.env.DB.prepare("SELECT estado, cliente_id FROM servicios WHERE id = ?").bind(id).first<{ estado: string; cliente_id: number }>();
  if (!s) return json({ error: "No existe" }, 404);
  if (s.estado !== body.estado) await cambiarEstado(c, id, s.estado, body.estado, s.cliente_id);
  return json({ ok: true });
}

/** POST /servicios/:id/eliminar — solo admin y solo en "Recibida". Borra fotos/videos/hoja de R2 y manda la carpeta de Drive a la papelera. */
export async function eliminarServicio(c: Ctx): Promise<Response> {
  const id = Number(c.params.id);
  if (c.usuario.rol !== "admin") return prohibido();
  const s = await c.env.DB.prepare("SELECT id, estado, cliente_id, motivo, drive_folder_id FROM servicios WHERE id = ?")
    .bind(id).first<{ id: number; estado: string; cliente_id: number; motivo: string; drive_folder_id: string | null }>();
  if (!s) return noEncontrado();
  if (s.estado !== "recibida") return redirigir(conMensaje(`/servicios/${id}`, "Solo se puede eliminar mientras está en Recibida.", "err"));
  const { results: archivos } = await c.env.DB.prepare(
    "SELECT r2_key FROM fotos WHERE servicio_id = ?1 UNION ALL SELECT r2_key FROM documentos WHERE servicio_id = ?1 UNION ALL SELECT firma_cliente FROM servicios WHERE id = ?1 AND firma_cliente IS NOT NULL UNION ALL SELECT firma_encargado FROM servicios WHERE id = ?1 AND firma_encargado IS NOT NULL",
  ).bind(id).all<{ r2_key: string }>();
  if (archivos.length) await c.env.ARCHIVOS.delete(archivos.map((a) => a.r2_key));
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM fotos WHERE servicio_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM documentos WHERE servicio_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM observaciones WHERE servicio_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM servicios WHERE id = ?").bind(id),
  ]);
  if (s.drive_folder_id) c.espera(papeleraDrive(c.env, s.drive_folder_id).catch(() => undefined));
  await registrar(c.env, c.usuario, `eliminó el servicio #${id}`, { cliente_id: s.cliente_id, detalle: s.motivo });
  return redirigir(conMensaje("/", `Servicio #${id} eliminado.`));
}

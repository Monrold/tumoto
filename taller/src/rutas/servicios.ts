import { aviso, fecha, html, pagina, raw } from "../html.ts";
import { ESTADOS, esEstado, nombreEstado, type Estado } from "../types.ts";
import { conMensaje, formulario, json, noEncontrado, opc, redirigir, registrar, type Ctx } from "../util.ts";
import { buscarClientes, camposMoto, insertarMoto, nombreMoto, type Cliente, type Moto } from "./clientes.ts";

interface TarjetaFila {
  id: number; motivo: string; estado: Estado; creado: string; actualizado: string; fecha_promesa: string | null;
  cliente: string; marca: string | null; modelo: string | null; anio: string | null; mecanico: string | null; mecanico_id: number | null;
}

function diasEnTaller(creado: string): string {
  const d = Math.floor((Date.now() - new Date(creado.replace(" ", "T") + "Z").getTime()) / 864e5);
  return d <= 0 ? "hoy" : d === 1 ? "1 día" : `${d} días`;
}

export async function tablero(c: Ctx): Promise<Response> {
  const mios = c.url.searchParams.get("mios") === "1";
  const { results } = await c.env.DB.prepare(
    `SELECT s.id, s.motivo, s.estado, s.creado, s.actualizado, s.fecha_promesa, s.mecanico_id,
       cl.nombre AS cliente, m.marca, m.modelo, m.anio, u.nombre AS mecanico
     FROM servicios s JOIN clientes cl ON cl.id = s.cliente_id JOIN motos m ON m.id = s.moto_id
     LEFT JOIN usuarios u ON u.id = s.mecanico_id
     WHERE (s.estado != 'entregada' OR s.entregado > datetime('now', '-14 days'))
       AND (?1 = 0 OR s.mecanico_id = ?2)
     ORDER BY s.actualizado DESC`,
  )
    .bind(mios ? 1 : 0, c.usuario.id)
    .all<TarjetaFila>();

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
      <div class="tablero">${columnas}</div>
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
  document.querySelectorAll('.tarjeta').forEach(function(t){
    t.addEventListener('dragstart', function(e){ arrastrada = t; t.classList.add('arrastrando'); e.dataTransfer.setData('text/plain', t.dataset.id); });
    t.addEventListener('dragend', function(){ t.classList.remove('arrastrando'); });
  });
  document.querySelectorAll('.col').forEach(function(col){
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

function camposServicio(mecanicos: { id: number; nombre: string }[], yo: number) {
  return html`<label for="motivo">¿Qué pide el cliente? / Falla reportada</label>
    <textarea id="motivo" name="motivo" required placeholder="Afinación completa, revisar ruido en motor…"></textarea>
    <div class="fila">
      <div><label for="km">Kilometraje</label><input id="km" name="km" inputmode="numeric"></div>
      <div><label for="presupuesto">Presupuesto / cotización</label><input id="presupuesto" name="presupuesto" placeholder="$"></div>
      <div><label for="fecha_promesa">Fecha de entrega prometida</label><input id="fecha_promesa" name="fecha_promesa" type="date"></div>
      <div><label for="mecanico_id">Mecánico</label><select id="mecanico_id" name="mecanico_id">
        <option value="">Sin asignar</option>
        ${mecanicos.map((m) => html`<option value="${m.id}" ${m.id === yo ? "selected" : ""}>${m.nombre}</option>`)}
      </select></div>
    </div>`;
}

export async function nuevoServicio(c: Ctx): Promise<Response> {
  const clienteId = Number(c.url.searchParams.get("cliente")) || null;
  const mecanicos = await mecanicosActivos(c);
  const err = aviso(c.url.searchParams.get("err"));

  if (clienteId) {
    const cl = await c.env.DB.prepare("SELECT * FROM clientes WHERE id = ?").bind(clienteId).first<Cliente>();
    if (!cl) return noEncontrado();
    const { results: motos } = await c.env.DB.prepare("SELECT * FROM motos WHERE cliente_id = ? ORDER BY id DESC").bind(clienteId).all<Moto>();
    return pagina({
      titulo: "Recibir moto",
      usuario: c.usuario,
      activo: "tablero",
      cuerpo: html`<p><a href="/servicios/nuevo">← Elegir otro cliente</a></p>
        <h1>Recibir moto de ${cl.nombre}</h1>${err}
        <form method="post" action="/servicios" class="panel">
          <input type="hidden" name="cliente_id" value="${cl.id}">
          <h2 style="margin-top:0">¿Qué moto trae?</h2>
          ${motos.map((m, i) => html`<label style="display:flex;gap:8px;align-items:center;color:var(--txt);font-size:15px">
            <input type="radio" name="moto_id" value="${m.id}" ${i === 0 ? "checked" : ""} style="width:auto">
            ${nombreMoto(m)} <span class="suave">${m.placas ?? ""}</span></label>`)}
          <label style="display:flex;gap:8px;align-items:center;color:var(--txt);font-size:15px">
            <input type="radio" name="moto_id" value="nueva" ${motos.length === 0 ? "checked" : ""} style="width:auto"> Otra moto (llenar abajo)</label>
          <details ${motos.length === 0 ? "open" : ""}><summary class="suave" style="cursor:pointer;margin-top:8px">Datos de la otra moto</summary>${camposMoto()}</details>
          <h2>Servicio</h2>
          ${camposServicio(mecanicos, c.usuario.id)}
          <div class="acciones"><button type="submit">Recibir moto</button></div>
        </form>`,
    });
  }

  const q = (c.url.searchParams.get("q") ?? "").trim();
  const encontrados = q ? await buscarClientes(c, q) : [];
  return pagina({
    titulo: "Recibir moto",
    usuario: c.usuario,
    activo: "tablero",
    cuerpo: html`<h1>Recibir moto</h1>${err}
      <div class="panel">
        <h2 style="margin-top:0">¿Ya vino antes?</h2>
        <form method="get" class="acciones" style="margin:0">
          <input name="q" value="${q}" placeholder="Nombre, teléfono o placas" aria-label="Buscar cliente" style="max-width:340px">
          <button class="sec" type="submit">Buscar cliente</button>
        </form>
        ${q && encontrados.length === 0 ? html`<p class="suave">No encontramos a nadie. Dalo de alta abajo.</p>` : ""}
        ${encontrados.map((cl) => html`<p style="margin:10px 0 0"><a href="/servicios/nuevo?cliente=${cl.id}"><strong>${cl.nombre}</strong></a>
          <span class="suave">${cl.telefono ?? ""} ${cl.motos ? `· ${cl.motos}` : ""}</span></p>`)}
      </div>
      <form method="post" action="/servicios" class="panel">
        <h2 style="margin-top:0">Cliente nuevo</h2>
        <input type="hidden" name="moto_id" value="nueva">
        <div class="fila">
          <div><label for="nombre">Nombre</label><input id="nombre" name="nombre" required></div>
          <div><label for="telefono">Teléfono / WhatsApp</label><input id="telefono" name="telefono" type="tel"></div>
          <div><label for="email">Correo (opcional)</label><input id="email" name="email" type="email"></div>
        </div>
        <h2>Moto</h2>
        ${camposMoto()}
        <h2>Servicio</h2>
        ${camposServicio(mecanicos, c.usuario.id)}
        <div class="acciones"><button type="submit">Recibir moto</button></div>
      </form>`,
  });
}

export async function crearServicio(c: Ctx): Promise<Response> {
  const f = await formulario(c.req);
  let clienteId = Number(f.cliente_id) || null;
  const volver = clienteId ? `/servicios/nuevo?cliente=${clienteId}` : "/servicios/nuevo";
  if (!f.motivo) return redirigir(conMensaje(volver, "Escribe qué pide el cliente.", "err"));

  if (!clienteId) {
    if (!f.nombre) return redirigir(conMensaje(volver, "Escribe el nombre del cliente.", "err"));
    const r = await c.env.DB.prepare("INSERT INTO clientes (nombre, telefono, email) VALUES (?, ?, ?)")
      .bind(f.nombre, opc(f.telefono), opc(f.email))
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
    if (!m) return redirigir(conMensaje(volver, "Elige una moto del cliente.", "err"));
    motoId = m.id;
  } else {
    if (!f.marca && !f.modelo) return redirigir(conMensaje(`/servicios/nuevo?cliente=${clienteId}`, "Escribe al menos la marca o el modelo de la moto.", "err"));
    motoId = await insertarMoto(c, clienteId, f);
  }

  const mecanicoId = Number(f.mecanico_id) || null;
  const r = await c.env.DB.prepare(
    `INSERT INTO servicios (cliente_id, moto_id, motivo, mecanico_id, km, presupuesto, fecha_promesa, creado_por)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(clienteId, motoId, f.motivo, mecanicoId, opc(f.km), opc(f.presupuesto), opc(f.fecha_promesa), c.usuario.id)
    .run();
  const id = Number(r.meta.last_row_id);
  await registrar(c.env, c.usuario, "recibió la moto", { servicio_id: id, cliente_id: clienteId, detalle: f.motivo });
  return redirigir(conMensaje(`/servicios/${id}`, "Moto recibida. Ya aparece en el tablero."));
}

interface ServicioDetalle {
  id: number; cliente_id: number; moto_id: number; motivo: string; estado: Estado; mecanico_id: number | null; km: string | null;
  presupuesto: string | null; fecha_promesa: string | null; creado: string; actualizado: string; entregado: string | null;
  cliente: string; telefono: string | null; marca: string | null; modelo: string | null; anio: string | null; placas: string | null; color: string | null;
  mecanico: string | null; recibio: string | null;
}

export async function detalleServicio(c: Ctx): Promise<Response> {
  const id = Number(c.params.id);
  const s = await c.env.DB.prepare(
    `SELECT s.*, cl.nombre AS cliente, cl.telefono, m.marca, m.modelo, m.anio, m.placas, m.color,
       u.nombre AS mecanico, r.nombre AS recibio
     FROM servicios s JOIN clientes cl ON cl.id = s.cliente_id JOIN motos m ON m.id = s.moto_id
     LEFT JOIN usuarios u ON u.id = s.mecanico_id LEFT JOIN usuarios r ON r.id = s.creado_por
     WHERE s.id = ?`,
  )
    .bind(id)
    .first<ServicioDetalle>();
  if (!s) return noEncontrado();
  const [mecanicos, movs] = await Promise.all([
    mecanicosActivos(c),
    c.env.DB.prepare(
      `SELECT b.fecha, b.accion, b.detalle, u.nombre AS quien FROM bitacora b LEFT JOIN usuarios u ON u.id = b.usuario_id
       WHERE b.servicio_id = ? ORDER BY b.id DESC`,
    ).bind(id).all<{ fecha: string; accion: string; detalle: string | null; quien: string | null }>(),
  ]);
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
        <div class="panel">
          <h2 style="margin-top:0">Cliente y moto</h2>
          <p style="margin:0"><a href="/clientes/${s.cliente_id}"><strong>${s.cliente}</strong></a> ${s.telefono ? html`· <a href="tel:${s.telefono}">${s.telefono}</a>` : ""}</p>
          <p class="suave">${[nombreMoto(s), s.color, s.placas ? `placas ${s.placas}` : ""].filter(Boolean).join(" · ")}</p>
          <p class="suave" style="font-size:13px">Recibió ${s.recibio ?? "—"} el ${fecha(s.creado)}${s.entregado ? ` · entregada el ${fecha(s.entregado)}` : ""}</p>
        </div>
        <div class="panel">
          <h2 style="margin-top:0">Servicio</h2>
          <form method="post" action="/servicios/${s.id}">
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
              <div><label for="presupuesto">Presupuesto</label><input id="presupuesto" name="presupuesto" value="${s.presupuesto ?? ""}"></div>
              <div><label for="fecha_promesa">Entrega prometida</label><input id="fecha_promesa" name="fecha_promesa" type="date" value="${s.fecha_promesa ?? ""}"></div>
            </div>
            <div class="acciones"><button type="submit">Guardar cambios</button></div>
          </form>
        </div>
      </div>
      <h2>Historial</h2>
      <div class="panel tabla"><table><tbody>
        ${movs.results.map((b) => html`<tr><td style="white-space:nowrap" class="suave">${fecha(b.fecha)}</td><td>${b.quien ?? "—"}</td><td>${b.accion}${b.detalle ? html` <span class="suave">· ${b.detalle}</span>` : ""}</td></tr>`)}
      </tbody></table></div>`,
  });
}

async function cambiarEstado(c: Ctx, id: number, anterior: string, nuevo: Estado, clienteId: number) {
  await c.env.DB.prepare(
    `UPDATE servicios SET estado = ?1, actualizado = datetime('now'),
       entregado = CASE WHEN ?1 = 'entregada' THEN coalesce(entregado, datetime('now')) ELSE NULL END
     WHERE id = ?2`,
  ).bind(nuevo, id).run();
  await registrar(c.env, c.usuario, `movió a "${nombreEstado(nuevo)}"`, { servicio_id: id, cliente_id: clienteId, detalle: `antes: ${nombreEstado(anterior)}` });
}

export async function actualizarServicio(c: Ctx): Promise<Response> {
  const id = Number(c.params.id);
  const s = await c.env.DB.prepare("SELECT * FROM servicios WHERE id = ?").bind(id).first<ServicioDetalle>();
  if (!s) return noEncontrado();
  const f = await formulario(c.req);
  if (!f.motivo) return redirigir(conMensaje(`/servicios/${id}`, "El motivo no puede ir vacío.", "err"));
  const mecanicoId = Number(f.mecanico_id) || null;
  const nuevos = { motivo: f.motivo, km: opc(f.km), presupuesto: opc(f.presupuesto), fecha_promesa: opc(f.fecha_promesa) };
  await c.env.DB.prepare(
    "UPDATE servicios SET motivo = ?, mecanico_id = ?, km = ?, presupuesto = ?, fecha_promesa = ?, actualizado = datetime('now') WHERE id = ?",
  ).bind(nuevos.motivo, mecanicoId, nuevos.km, nuevos.presupuesto, nuevos.fecha_promesa, id).run();

  if (mecanicoId !== s.mecanico_id) {
    const m = mecanicoId ? await c.env.DB.prepare("SELECT nombre FROM usuarios WHERE id = ?").bind(mecanicoId).first<{ nombre: string }>() : null;
    await registrar(c.env, c.usuario, m ? `asignó a ${m.nombre}` : "quitó al mecánico", { servicio_id: id, cliente_id: s.cliente_id });
  }
  const cambios = (["motivo", "km", "presupuesto", "fecha_promesa"] as const).filter((k) => (s[k] ?? null) !== nuevos[k]);
  if (cambios.length) {
    const nombres = { motivo: "motivo", km: "kilometraje", presupuesto: "presupuesto", fecha_promesa: "fecha prometida" };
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

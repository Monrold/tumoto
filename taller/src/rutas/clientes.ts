import { aviso, fecha, html, pagina } from "../html.ts";
import { nombreEstado } from "../types.ts";
import { conMensaje, formulario, noEncontrado, opc, redirigir, registrar, type Ctx } from "../util.ts";

export interface Cliente { id: number; nombre: string; telefono: string | null; telefono2: string | null; direccion: string | null; email: string | null; notas: string | null; drive_folder_id: string | null; creado: string }
export interface Moto { id: number; cliente_id: number; marca: string | null; modelo: string | null; anio: string | null; placas: string | null; color: string | null; niv: string | null }

export function nombreMoto(m: Partial<Moto>): string {
  const t = [m.marca, m.modelo, m.anio].filter(Boolean).join(" ");
  return t || "Moto sin datos";
}

export async function buscarClientes(c: Ctx, q: string): Promise<(Cliente & { motos: string | null; servicios: number })[]> {
  const like = `%${q.replace(/[%_]/g, "")}%`;
  const { results } = await c.env.DB.prepare(
    `SELECT c.*, (SELECT group_concat(trim(coalesce(m.marca,'') || ' ' || coalesce(m.modelo,'')), ', ') FROM motos m WHERE m.cliente_id = c.id) AS motos,
       (SELECT COUNT(*) FROM servicios s WHERE s.cliente_id = c.id) AS servicios
     FROM clientes c
     WHERE ?1 = '' OR c.nombre LIKE ?2 OR c.telefono LIKE ?2
       OR EXISTS (SELECT 1 FROM motos m WHERE m.cliente_id = c.id AND (m.placas LIKE ?2 OR m.modelo LIKE ?2 OR m.marca LIKE ?2))
     ORDER BY c.id DESC LIMIT 100`,
  )
    .bind(q, like)
    .all<Cliente & { motos: string | null; servicios: number }>();
  return results;
}

export async function listaClientes(c: Ctx): Promise<Response> {
  const q = (c.url.searchParams.get("q") ?? "").trim();
  const clientes = await buscarClientes(c, q);
  return pagina({
    titulo: "Clientes",
    usuario: c.usuario,
    activo: "clientes",
    cuerpo: html`<h1>Clientes</h1>
      ${aviso(c.url.searchParams.get("err"))}
      <form method="get" class="acciones" style="margin:0 0 12px">
        <input name="q" value="${q}" placeholder="Nombre, teléfono, placas o modelo" aria-label="Buscar cliente" style="max-width:340px">
        <button class="sec" type="submit">Buscar</button>
        <a class="btn" href="/servicios/nuevo">Recibir moto</a>
      </form>
      <div class="panel tabla">
        <table>
          <thead><tr><th>Cliente</th><th>Teléfono</th><th>Motos</th><th>Servicios</th></tr></thead>
          <tbody>
          ${clientes.length === 0 ? html`<tr><td colspan="4" class="suave">${q ? "Nadie coincide con esa búsqueda." : "Aún no hay clientes. Se crean al recibir una moto."}</td></tr>` : ""}
          ${clientes.map((cl) => html`<tr>
            <td><a href="/clientes/${cl.id}">${cl.nombre}</a></td>
            <td>${cl.telefono ?? ""}</td>
            <td>${cl.motos ?? ""}</td>
            <td>${cl.servicios}</td>
          </tr>`)}
          </tbody>
        </table>
      </div>`,
  });
}

export async function expediente(c: Ctx): Promise<Response> {
  const id = Number(c.params.id);
  const cl = await c.env.DB.prepare("SELECT * FROM clientes WHERE id = ?").bind(id).first<Cliente>();
  if (!cl) return noEncontrado();
  const [motos, servicios, movs] = await Promise.all([
    c.env.DB.prepare("SELECT * FROM motos WHERE cliente_id = ? ORDER BY id").bind(id).all<Moto>(),
    c.env.DB.prepare(
      `SELECT s.id, s.motivo, s.estado, s.creado, s.entregado, m.marca, m.modelo, m.anio, u.nombre AS mecanico
       FROM servicios s JOIN motos m ON m.id = s.moto_id LEFT JOIN usuarios u ON u.id = s.mecanico_id
       WHERE s.cliente_id = ? ORDER BY s.id DESC`,
    ).bind(id).all<{ id: number; motivo: string; estado: string; creado: string; entregado: string | null; marca: string; modelo: string; anio: string; mecanico: string | null }>(),
    c.env.DB.prepare(
      `SELECT b.fecha, b.accion, b.detalle, u.nombre AS quien FROM bitacora b LEFT JOIN usuarios u ON u.id = b.usuario_id
       WHERE b.cliente_id = ?1 OR b.servicio_id IN (SELECT id FROM servicios WHERE cliente_id = ?1)
       ORDER BY b.id DESC LIMIT 50`,
    ).bind(id).all<{ fecha: string; accion: string; detalle: string | null; quien: string | null }>(),
  ]);
  return pagina({
    titulo: cl.nombre,
    usuario: c.usuario,
    activo: "clientes",
    cuerpo: html`<p><a href="/clientes">← Clientes</a></p>
      <h1>Expediente de ${cl.nombre}</h1>
      ${aviso(c.url.searchParams.get("err"))}${aviso(c.url.searchParams.get("ok"), true)}
      <div class="acciones" style="margin:0 0 16px"><a class="btn" href="/servicios/nuevo?cliente=${cl.id}">Recibir moto de este cliente</a></div>

      <h2>Servicios</h2>
      <div class="panel tabla">
        <table>
          <thead><tr><th>#</th><th>Moto</th><th>Qué se pidió</th><th>Estado</th><th>Mecánico</th><th>Ingreso</th></tr></thead>
          <tbody>
          ${servicios.results.length === 0 ? html`<tr><td colspan="6" class="suave">Sin servicios todavía.</td></tr>` : ""}
          ${servicios.results.map((s) => html`<tr>
            <td><a href="/servicios/${s.id}">#${s.id}</a></td>
            <td>${nombreMoto(s)}</td>
            <td>${s.motivo}</td>
            <td><span class="etq">${nombreEstado(s.estado)}</span></td>
            <td>${s.mecanico ?? html`<span class="suave">Sin asignar</span>`}</td>
            <td style="white-space:nowrap">${fecha(s.creado)}</td>
          </tr>`)}
          </tbody>
        </table>
      </div>

      <div class="fila" style="gap:16px;align-items:start">
        <div class="panel">
          <h2 style="margin-top:0">Datos del cliente</h2>
          <form method="post" action="/clientes/${cl.id}">
            <label for="nombre">Nombre</label><input id="nombre" name="nombre" value="${cl.nombre}" required>
            <label for="telefono">Teléfono / WhatsApp</label><input id="telefono" name="telefono" type="tel" value="${cl.telefono ?? ""}">
            <label for="telefono2">Otro celular</label><input id="telefono2" name="telefono2" type="tel" value="${cl.telefono2 ?? ""}">
            <label for="email">Correo</label><input id="email" name="email" type="email" value="${cl.email ?? ""}">
            <label for="direccion">Dirección</label><input id="direccion" name="direccion" value="${cl.direccion ?? ""}">
            <label for="notas">Notas</label><textarea id="notas" name="notas">${cl.notas ?? ""}</textarea>
            <p class="suave" style="font-size:13px">Cliente desde ${fecha(cl.creado)}</p>
            <div class="acciones"><button type="submit">Guardar datos</button></div>
          </form>
        </div>
        <div class="panel">
          <h2 style="margin-top:0">Motos</h2>
          ${motos.results.map((m) => html`<p style="margin:0 0 8px"><strong>${nombreMoto(m)}</strong>
            <span class="suave">${[m.color, m.placas ? `placas ${m.placas}` : "", m.niv ? `NIV ${m.niv}` : ""].filter(Boolean).join(" · ")}</span></p>`)}
          <h2>Agregar moto</h2>
          <form method="post" action="/clientes/${cl.id}/motos">
            ${camposMoto()}
            <div class="acciones"><button type="submit" class="sec">Agregar moto</button></div>
          </form>
        </div>
      </div>

      <h2>Movimientos</h2>
      <div class="panel tabla">
        <table><tbody>
          ${movs.results.map((b) => html`<tr><td style="white-space:nowrap" class="suave">${fecha(b.fecha)}</td><td>${b.quien ?? "—"}</td><td>${b.accion}${b.detalle ? html` <span class="suave">· ${b.detalle}</span>` : ""}</td></tr>`)}
        </tbody></table>
      </div>`,
  });
}

export function camposMoto(prefijo = ""): ReturnType<typeof html> {
  const id = (n: string) => `${prefijo}${n}`;
  return html`<div class="fila">
    <div><label for="${id("marca")}">Marca</label><input id="${id("marca")}" name="marca" placeholder="Italika, Yamaha…"></div>
    <div><label for="${id("modelo")}">Modelo</label><input id="${id("modelo")}" name="modelo" placeholder="FT150, FZ25…"></div>
  </div>
  <div class="fila">
    <div><label for="${id("anio")}">Año</label><input id="${id("anio")}" name="anio" inputmode="numeric"></div>
    <div><label for="${id("color")}">Color</label><input id="${id("color")}" name="color"></div>
    <div><label for="${id("placas")}">Placas</label><input id="${id("placas")}" name="placas"></div>
    <div><label for="${id("niv")}">NIV (opcional)</label><input id="${id("niv")}" name="niv"></div>
  </div>`;
}

export async function actualizarCliente(c: Ctx): Promise<Response> {
  const id = Number(c.params.id);
  const f = await formulario(c.req);
  if (!f.nombre) return redirigir(conMensaje(`/clientes/${id}`, "El nombre no puede ir vacío.", "err"));
  const r = await c.env.DB.prepare("UPDATE clientes SET nombre = ?, telefono = ?, telefono2 = ?, email = ?, direccion = ?, notas = ? WHERE id = ?")
    .bind(f.nombre, opc(f.telefono), opc(f.telefono2), opc(f.email), opc(f.direccion), opc(f.notas), id)
    .run();
  if (!r.meta.changes) return noEncontrado();
  await registrar(c.env, c.usuario, "actualizó datos del cliente", { cliente_id: id, detalle: f.nombre });
  return redirigir(conMensaje(`/clientes/${id}`, "Datos guardados."));
}

export async function agregarMoto(c: Ctx): Promise<Response> {
  const id = Number(c.params.id);
  const cl = await c.env.DB.prepare("SELECT id FROM clientes WHERE id = ?").bind(id).first();
  if (!cl) return noEncontrado();
  const f = await formulario(c.req);
  if (!f.marca && !f.modelo) return redirigir(conMensaje(`/clientes/${id}`, "Escribe al menos la marca o el modelo.", "err"));
  await insertarMoto(c, id, f);
  await registrar(c.env, c.usuario, "agregó una moto", { cliente_id: id, detalle: nombreMoto(f) });
  return redirigir(conMensaje(`/clientes/${id}`, "Moto agregada."));
}

export async function insertarMoto(c: Ctx, clienteId: number, f: Record<string, string>): Promise<number> {
  const r = await c.env.DB.prepare("INSERT INTO motos (cliente_id, marca, modelo, anio, placas, color, niv) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(clienteId, opc(f.marca), opc(f.modelo), opc(f.anio), opc(f.placas)?.toUpperCase() ?? null, opc(f.color), opc(f.niv)?.toUpperCase() ?? null)
    .run();
  return Number(r.meta.last_row_id);
}


import { aviso, fecha, html, pagina } from "../html.ts";
import { cerrarSesionesDe, hashPassword, validarPassword } from "../auth.ts";
import { conMensaje, formulario, noEncontrado, prohibido, redirigir, registrar, type Ctx } from "../util.ts";

interface Fila { id: number; nombre: string; usuario: string; rol: string; activo: number; creado: string; abiertos: number }

export async function listaMecanicos(c: Ctx): Promise<Response> {
  if (c.usuario.rol !== "admin") return prohibido();
  const { results } = await c.env.DB.prepare(
    `SELECT u.id, u.nombre, u.usuario, u.rol, u.activo, u.creado,
       (SELECT COUNT(*) FROM servicios s WHERE s.mecanico_id = u.id AND s.estado != 'entregada') AS abiertos
     FROM usuarios u ORDER BY u.activo DESC, u.nombre`,
  ).all<Fila>();
  return pagina({
    titulo: "Mecánicos",
    usuario: c.usuario,
    activo: "mecanicos",
    cuerpo: html`<h1>Mecánicos y usuarios</h1>
      ${aviso(c.url.searchParams.get("err"))}${aviso(c.url.searchParams.get("ok"), true)}
      <div class="panel tabla">
        <table>
          <thead><tr><th>Nombre</th><th>Usuario</th><th>Rol</th><th>Servicios abiertos</th><th>Estado</th><th></th></tr></thead>
          <tbody>
          ${results.map((u) => html`<tr>
            <td>${u.nombre}</td>
            <td><code>${u.usuario}</code></td>
            <td><span class="etq ${u.rol}">${u.rol === "admin" ? "Admin" : "Mecánico"}</span></td>
            <td>${u.abiertos}</td>
            <td>${u.activo ? "Activo" : html`<span class="suave">Desactivado</span>`}</td>
            <td><a href="/mecanicos/${u.id}">Editar</a></td>
          </tr>`)}
          </tbody>
        </table>
      </div>
      <div class="panel" style="max-width:560px">
        <h2 style="margin-top:0">Agregar mecánico</h2>
        <form method="post" action="/mecanicos">
          <div class="fila">
            <div><label for="nombre">Nombre</label><input id="nombre" name="nombre" required></div>
            <div><label for="usuario">Usuario para entrar</label><input id="usuario" name="usuario" required autocomplete="off" pattern="[A-Za-z0-9._-]{3,30}" title="3 a 30 letras, números, punto o guion"></div>
          </div>
          <div class="fila">
            <div><label for="password">Contraseña inicial</label><input id="password" name="password" type="text" required minlength="8" autocomplete="off"></div>
            <div><label for="rol">Rol</label><select id="rol" name="rol"><option value="mecanico">Mecánico</option><option value="admin">Admin</option></select></div>
          </div>
          <p class="suave" style="font-size:13px">Pásale su usuario y contraseña; puede cambiarla en "Mi cuenta".</p>
          <div class="acciones"><button type="submit">Agregar</button></div>
        </form>
      </div>`,
  });
}

export async function crearMecanico(c: Ctx): Promise<Response> {
  if (c.usuario.rol !== "admin") return prohibido();
  const f = await formulario(c.req);
  const rol = f.rol === "admin" ? "admin" : "mecanico";
  if (!f.nombre || !/^[A-Za-z0-9._-]{3,30}$/.test(f.usuario ?? "")) {
    return redirigir(conMensaje("/mecanicos", "Revisa el nombre y el usuario (3 a 30 letras o números).", "err"));
  }
  const err = validarPassword(f.password ?? "");
  if (err) return redirigir(conMensaje("/mecanicos", err, "err"));
  const existe = await c.env.DB.prepare("SELECT id FROM usuarios WHERE usuario = ?").bind(f.usuario).first();
  if (existe) return redirigir(conMensaje("/mecanicos", `Ya existe el usuario "${f.usuario}".`, "err"));
  const { hash, salt } = await hashPassword(f.password);
  await c.env.DB.prepare("INSERT INTO usuarios (nombre, usuario, hash, salt, rol) VALUES (?, ?, ?, ?, ?)")
    .bind(f.nombre, f.usuario, hash, salt, rol)
    .run();
  await registrar(c.env, c.usuario, `dio de alta a ${f.nombre} (${rol === "admin" ? "admin" : "mecánico"})`);
  return redirigir(conMensaje("/mecanicos", `${f.nombre} ya puede entrar con el usuario "${f.usuario}".`));
}

export async function editarMecanico(c: Ctx): Promise<Response> {
  if (c.usuario.rol !== "admin") return prohibido();
  const id = Number(c.params.id);
  const u = await c.env.DB.prepare("SELECT id, nombre, usuario, rol, activo, creado FROM usuarios WHERE id = ?")
    .bind(id)
    .first<Fila>();
  if (!u) return noEncontrado();
  const yo = u.id === c.usuario.id;

  if (c.req.method === "POST") {
    const f = await formulario(c.req);
    const volver = `/mecanicos/${id}`;
    if (f.accion === "datos") {
      if (!f.nombre) return redirigir(conMensaje(volver, "El nombre no puede ir vacío.", "err"));
      const rol = yo ? "admin" : f.rol === "admin" ? "admin" : "mecanico";
      const activo = yo ? 1 : f.activo === "1" ? 1 : 0;
      await c.env.DB.prepare("UPDATE usuarios SET nombre = ?, rol = ?, activo = ? WHERE id = ?").bind(f.nombre, rol, activo, id).run();
      if (!activo) await cerrarSesionesDe(c.env, id);
      const cambios = [
        f.nombre !== u.nombre ? `nombre a "${f.nombre}"` : "",
        rol !== u.rol ? `rol a ${rol}` : "",
        activo !== u.activo ? (activo ? "lo reactivó" : "lo desactivó") : "",
      ].filter(Boolean);
      if (cambios.length) await registrar(c.env, c.usuario, `editó a ${u.nombre}: ${cambios.join(", ")}`);
      return redirigir(conMensaje(volver, "Cambios guardados."));
    }
    if (f.accion === "password") {
      const err = validarPassword(f.password ?? "");
      if (err) return redirigir(conMensaje(volver, err, "err"));
      const { hash, salt } = await hashPassword(f.password);
      await c.env.DB.prepare("UPDATE usuarios SET hash = ?, salt = ? WHERE id = ?").bind(hash, salt, id).run();
      await cerrarSesionesDe(c.env, id);
      await registrar(c.env, c.usuario, `cambió la contraseña de ${u.nombre}`);
      return redirigir(yo ? "/login" : conMensaje(volver, "Contraseña cambiada. Tendrá que volver a entrar."));
    }
    return redirigir(volver);
  }

  return pagina({
    titulo: u.nombre,
    usuario: c.usuario,
    activo: "mecanicos",
    cuerpo: html`<p><a href="/mecanicos">← Mecánicos</a></p>
      <h1>${u.nombre}</h1>
      ${aviso(c.url.searchParams.get("err"))}${aviso(c.url.searchParams.get("ok"), true)}
      <div class="panel" style="max-width:520px">
        <p class="suave">Usuario <code>${u.usuario}</code> · alta ${fecha(u.creado)}</p>
        <form method="post">
          <input type="hidden" name="accion" value="datos">
          <label for="nombre">Nombre</label><input id="nombre" name="nombre" value="${u.nombre}" required>
          ${yo
            ? html`<p class="suave" style="font-size:13px">No puedes quitarte el rol de admin ni desactivarte a ti mismo.</p>`
            : html`<div class="fila">
                <div><label for="rol">Rol</label><select id="rol" name="rol">
                  <option value="mecanico" ${u.rol === "mecanico" ? "selected" : ""}>Mecánico</option>
                  <option value="admin" ${u.rol === "admin" ? "selected" : ""}>Admin</option></select></div>
                <div><label for="activo">Acceso</label><select id="activo" name="activo">
                  <option value="1" ${u.activo ? "selected" : ""}>Activo</option>
                  <option value="0" ${!u.activo ? "selected" : ""}>Desactivado (no puede entrar)</option></select></div>
              </div>`}
          <div class="acciones"><button type="submit">Guardar cambios</button></div>
        </form>
      </div>
      <div class="panel" style="max-width:520px">
        <h2 style="margin-top:0">Poner contraseña nueva</h2>
        <form method="post">
          <input type="hidden" name="accion" value="password">
          <label for="password">Contraseña nueva</label><input id="password" name="password" type="text" minlength="8" required autocomplete="off">
          <div class="acciones"><button type="submit" class="sec">Cambiar contraseña</button></div>
        </form>
      </div>`,
  });
}

export async function bitacora(c: Ctx): Promise<Response> {
  if (c.usuario.rol !== "admin") return prohibido();
  const quien = Number(c.url.searchParams.get("usuario")) || null;
  const { results: usuarios } = await c.env.DB.prepare("SELECT id, nombre FROM usuarios ORDER BY nombre").all<{ id: number; nombre: string }>();
  const { results } = await c.env.DB.prepare(
    `SELECT b.fecha, b.accion, b.detalle, b.servicio_id, b.cliente_id, u.nombre AS quien
     FROM bitacora b LEFT JOIN usuarios u ON u.id = b.usuario_id
     WHERE (?1 IS NULL OR b.usuario_id = ?1)
     ORDER BY b.id DESC LIMIT 300`,
  )
    .bind(quien)
    .all<{ fecha: string; accion: string; detalle: string | null; servicio_id: number | null; cliente_id: number | null; quien: string | null }>();
  return pagina({
    titulo: "Bitácora",
    usuario: c.usuario,
    activo: "bitacora",
    cuerpo: html`<h1>Bitácora: quién hizo qué</h1>
      <form method="get" class="acciones" style="margin:0 0 12px">
        <label for="usuario" style="margin:0">Filtrar por</label>
        <select id="usuario" name="usuario" style="width:auto">
          <option value="">Todos</option>
          ${usuarios.map((u) => html`<option value="${u.id}" ${u.id === quien ? "selected" : ""}>${u.nombre}</option>`)}
        </select>
        <button class="sec" type="submit">Ver</button>
      </form>
      <div class="panel tabla">
        <table>
          <thead><tr><th>Cuándo</th><th>Quién</th><th>Qué hizo</th><th></th></tr></thead>
          <tbody>
          ${results.length === 0 ? html`<tr><td colspan="4" class="suave">Todavía no hay movimientos.</td></tr>` : ""}
          ${results.map((b) => html`<tr>
            <td style="white-space:nowrap">${fecha(b.fecha)}</td>
            <td>${b.quien ?? "—"}</td>
            <td>${b.accion}${b.detalle ? html`<div class="suave" style="font-size:13px">${b.detalle}</div>` : ""}</td>
            <td>${b.servicio_id ? html`<a href="/servicios/${b.servicio_id}">Servicio #${b.servicio_id}</a>` : b.cliente_id ? html`<a href="/clientes/${b.cliente_id}">Cliente</a>` : ""}</td>
          </tr>`)}
          </tbody>
        </table>
      </div>`,
  });
}

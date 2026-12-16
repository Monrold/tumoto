import { panelAvisos } from "./avisos.ts";
import type { Env } from "../types.ts";
import { aviso, html, pagina } from "../html.ts";
import {
  cerrarSesion, cerrarSesionesDe, cookieBorrar, cookieSesion, crearSesion, hashPassword, validarPassword, verificarPassword,
} from "../auth.ts";
import { formulario, redirigir, registrar, conMensaje, type Ctx } from "../util.ts";

export function paginaLogin(error?: string, usuario = ""): Response {
  return pagina({
    titulo: "Entrar",
    cuerpo: html`<div class="login panel">
      <img class="logo-login" src="/logo.svg?v=2" alt="Tu Moto">
      <h1 style="text-align:center">Custom · Taller</h1>
      ${aviso(error)}
      <form method="post" action="/login">
        <label for="usuario">Usuario</label>
        <input id="usuario" name="usuario" autocomplete="username" required value="${usuario}" autofocus>
        <label for="password">Contraseña</label>
        <input id="password" name="password" type="password" autocomplete="current-password" required>
        <div class="acciones"><button type="submit">Entrar</button></div>
      </form>
    </div>`,
  });
}

export async function login(env: Env, req: Request): Promise<Response> {
  const f = await formulario(req);
  const u = await env.DB.prepare("SELECT id, nombre, usuario, rol, activo, hash, salt FROM usuarios WHERE usuario = ?")
    .bind(f.usuario ?? "")
    .first<{ id: number; nombre: string; usuario: string; rol: "admin" | "mecanico"; activo: number; hash: string; salt: string }>();
  const ok = u && u.activo === 1 && (await verificarPassword(f.password ?? "", u.hash, u.salt));
  if (!u || !ok) {
    return paginaLogin("Usuario o contraseña incorrectos.", f.usuario);
  }
  const token = await crearSesion(env, u.id);
  await registrar(env, u, "entró a la app");
  return redirigir("/", { "Set-Cookie": cookieSesion(token) });
}

export async function logout(env: Env, req: Request): Promise<Response> {
  await cerrarSesion(env, req);
  return redirigir("/login", { "Set-Cookie": cookieBorrar() });
}

async function hayUsuarios(env: Env): Promise<boolean> {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM usuarios").first<{ n: number }>();
  return (r?.n ?? 0) > 0;
}

/** Alta del primer admin. Solo funciona si aún no hay usuarios y con la clave SETUP_KEY. */
export async function setup(env: Env, req: Request): Promise<Response> {
  if (await hayUsuarios(env)) return redirigir("/login");
  if (!env.SETUP_KEY) {
    return pagina({
      titulo: "Configurar",
      cuerpo: html`<div class="login panel"><h1>Falta configurar</h1>
        <p>Primero define la clave de instalación con <code>npx wrangler secret put SETUP_KEY</code>.</p></div>`,
    });
  }
  let error = "";
  let f: Record<string, string> = {};
  if (req.method === "POST") {
    f = await formulario(req);
    if (f.clave !== env.SETUP_KEY) error = "La clave de instalación no es correcta.";
    else if (!f.nombre || !f.usuario) error = "Escribe tu nombre y un usuario.";
    else error = validarPassword(f.password ?? "") ?? "";
    if (!error) {
      const { hash, salt } = await hashPassword(f.password);
      const r = await env.DB.prepare("INSERT INTO usuarios (nombre, usuario, hash, salt, rol) VALUES (?, ?, ?, ?, 'admin')")
        .bind(f.nombre, f.usuario, hash, salt)
        .run();
      const id = Number(r.meta.last_row_id);
      const token = await crearSesion(env, id);
      await registrar(env, { id, nombre: f.nombre, usuario: f.usuario, rol: "admin", activo: 1 }, "creó la cuenta de admin");
      return redirigir("/", { "Set-Cookie": cookieSesion(token) });
    }
  }
  return pagina({
    titulo: "Crear admin",
    cuerpo: html`<div class="login panel">
      <h1>Crear cuenta de admin</h1>
      <p class="suave">Solo se hace una vez. Después darás de alta a los mecánicos desde la app.</p>
      ${aviso(error)}
      <form method="post" action="/setup">
        <label for="clave">Clave de instalación</label>
        <input id="clave" name="clave" type="password" required>
        <label for="nombre">Tu nombre</label>
        <input id="nombre" name="nombre" required value="${f.nombre ?? ""}">
        <label for="usuario">Usuario para entrar</label>
        <input id="usuario" name="usuario" autocomplete="username" required value="${f.usuario ?? ""}">
        <label for="password">Contraseña (mínimo 8 caracteres)</label>
        <input id="password" name="password" type="password" autocomplete="new-password" required minlength="8">
        <div class="acciones"><button type="submit">Crear cuenta</button></div>
      </form>
    </div>`,
  });
}

export async function cuenta(c: Ctx): Promise<Response> {
  const { env, req, usuario } = c;
  if (req.method === "POST") {
    const f = await formulario(req);
    const u = await env.DB.prepare("SELECT hash, salt FROM usuarios WHERE id = ?").bind(usuario.id).first<{ hash: string; salt: string }>();
    let err = "";
    if (!u || !(await verificarPassword(f.actual ?? "", u.hash, u.salt))) err = "Tu contraseña actual no es correcta.";
    else if (f.nueva !== f.repetir) err = "Las contraseñas nuevas no coinciden.";
    else err = validarPassword(f.nueva ?? "") ?? "";
    if (err) return redirigir(conMensaje("/cuenta", err, "err"));
    const { hash, salt } = await hashPassword(f.nueva);
    await env.DB.prepare("UPDATE usuarios SET hash = ?, salt = ? WHERE id = ?").bind(hash, salt, usuario.id).run();
    await cerrarSesionesDe(env, usuario.id);
    const token = await crearSesion(env, usuario.id);
    await registrar(env, usuario, "cambió su contraseña");
    return redirigir(conMensaje("/cuenta", "Contraseña actualizada."), { "Set-Cookie": cookieSesion(token) });
  }
  return pagina({
    titulo: "Mi cuenta",
    usuario,
    cuerpo: html`<h1>Mi cuenta</h1>
      ${aviso(c.url.searchParams.get("err"))}${aviso(c.url.searchParams.get("ok"), true)}
      <div class="panel" style="max-width:420px">
        <p><strong>${usuario.nombre}</strong> · usuario <code>${usuario.usuario}</code> · <span class="etq ${usuario.rol}">${usuario.rol === "admin" ? "Admin" : "Mecánico"}</span></p>
        <h2>Cambiar contraseña</h2>
        <form method="post" action="/cuenta">
          <label for="actual">Contraseña actual</label>
          <input id="actual" name="actual" type="password" autocomplete="current-password" required>
          <label for="nueva">Contraseña nueva</label>
          <input id="nueva" name="nueva" type="password" autocomplete="new-password" required minlength="8">
          <label for="repetir">Repite la contraseña nueva</label>
          <input id="repetir" name="repetir" type="password" autocomplete="new-password" required minlength="8">
          <div class="acciones"><button type="submit">Guardar contraseña</button></div>
        </form>
      </div>
      ${panelAvisos()}`,
  });
}

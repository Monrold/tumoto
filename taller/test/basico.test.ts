import { test } from "node:test";
import assert from "node:assert/strict";
import { html, esc } from "../src/html.ts";
import { encontrarRuta } from "../src/index.ts";
import { hashPassword, verificarPassword } from "../src/auth.ts";

test("escapa HTML de lo que escriben los usuarios", () => {
  assert.equal(esc(`<script>"x"</script>`), "&lt;script&gt;&quot;x&quot;&lt;/script&gt;");
  assert.equal(html`<p>${"<b>"}</p>`.v, "<p>&lt;b&gt;</p>");
  assert.equal(html`<p>${html`<b>ok</b>`}</p>`.v, "<p><b>ok</b></p>");
});

test("router: rutas y parámetros", () => {
  assert.equal(encontrarRuta("GET", "/servicios/12")?.params.id, "12");
  assert.ok(encontrarRuta("GET", "/servicios/nuevo"));
  assert.equal(encontrarRuta("GET", "/servicios/abc"), null);
  assert.ok(encontrarRuta("POST", "/api/servicios/3/estado"));
  assert.equal(encontrarRuta("DELETE", "/servicios/3"), null);
});

test("contraseñas: hash y verificación", async () => {
  const { hash, salt } = await hashPassword("supersecreta");
  assert.ok(await verificarPassword("supersecreta", hash, salt));
  assert.ok(!(await verificarPassword("otra-cosa", hash, salt)));
});

test("número de WhatsApp y mensaje al cliente", async () => {
  const { numeroWhatsApp, mensajeCliente } = await import("../src/rutas/compartir.ts");
  assert.equal(numeroWhatsApp("55 1234 5678"), "525512345678");
  assert.equal(numeroWhatsApp("+52 1 55 1234 5678"), "525512345678");
  assert.equal(numeroWhatsApp("123"), null);
  const m = mensajeCliente({ nombre: "Juan Pérez", moto: "Italika FT150", enlace: "https://x/c/abc", lista: true });
  assert.match(m, /Qué onda, Juan!/);
  assert.match(m, /Italika FT150/);
  assert.match(m, /quedó lista/);
});

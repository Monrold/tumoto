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

test("fechas y horas locales", async () => {
  const { fechaLocal, horaLocal, ahoraLocal } = await import("../src/html.ts");
  assert.equal(fechaLocal("2026-12-15T09:05"), "15-dic, 9:05 a.m.");
  assert.equal(fechaLocal("2026-12-15", false), "15-dic");
  assert.equal(horaLocal("17:30"), "5:30 p.m.");
  assert.equal(horaLocal("00:10"), "12:10 a.m.");
  assert.match(ahoraLocal(), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
});

test("citas del Calendar contra motos que entraron", async () => {
  const { emparejar } = await import("../src/rutas/google.ts");
  const ev = (summary: string, description = "", h = "10:00") => ({ id: summary, summary, description, start: { dateTime: `2026-12-16T${h}:00-06:00` } });
  const r = emparejar(
    [ev("Servicio completo - Fabian (Hunk 160r)", "Cliente: Fabian (5951614939)"), ev("Revisión CF250 - Meigan Merino"), ev("Afinación - Jorge Muñoz", "", "09:00")],
    [{ id: 7, cliente: "Fabián Ruiz", telefono: "595 161 4939", telefono2: null }, { id: 8, cliente: "Jorge Munoz", telefono: null, telefono2: null }],
  );
  assert.equal(r[0].servicio?.id, 7); // por teléfono
  assert.equal(r[1].servicio, null); // no llegó
  assert.equal(r[2].servicio?.id, 8); // por nombre, sin acentos
  assert.equal(r[2].hora, "09:00");
  // González en el Calendar, Gonzales en la app; y la cita ligada por id aunque el nombre no se parezca
  const r2 = emparejar(
    [ev("Servicio Vento - Raúl González"), ev("Cita - Pancho")],
    [{ id: 9, cliente: "Raul Gonzales", telefono: null, telefono2: null }, { id: 10, cita_id: "Cita - Pancho", cliente: "Francisco Pérez", telefono: null, telefono2: null }],
  );
  assert.equal(r2[0].servicio?.id, 9);
  assert.equal(r2[1].servicio?.id, 10);
});

test("importe del renglón = cantidad × precio", async () => {
  const { importeRenglon } = await import("../src/formato.ts");
  assert.equal(importeRenglon({ cant: "2", desc: "Balata", importe: "150" }), "$300");
  assert.equal(importeRenglon({ cant: "", desc: "M.O.", importe: "$1,200" }), "$1,200");
  assert.equal(importeRenglon({ cant: "3", desc: "x", importe: "" }), "");
});

test("citas atrasadas: 30 min de tolerancia y las de todo el día desde las 9", async () => {
  const { citasAtrasadas, masMinutos } = await import("../src/rutas/google.ts");
  assert.equal(masMinutos("09:45", 30), "10:15");
  const c = (hora: string, reg = false) => ({ evento: {} as never, hora, titulo: hora || "todo", servicio: reg ? { id: 1, cliente: "x" } : null });
  const r = citasAtrasadas([c("09:00"), c("10:00"), c(""), c("08:00", true)], "09:40");
  assert.deepEqual(r.map((x) => x.titulo), ["09:00", "todo"]);
});

test("datos de la cita del Calendar", async () => {
  const { datosDeCita } = await import("../src/rutas/google.ts");
  let d = datosDeCita({ summary: "Servicio completo - Fabian (Hunk 160r)", description: "Cliente: Fabian (5951614939)\nActividad: Servicio completo\nCosto: $1,400" });
  assert.deepEqual(d, { nombre: "Fabian", telefono: "5951614939", moto: "Hunk 160r", motivo: "Servicio completo" });
  d = datosDeCita({ summary: "Cita: Erick Mata - Dominar 400", description: "Contacto: 56 1546 4188\nActividad: Meter scanner, revisar CDI" });
  assert.deepEqual(d, { nombre: "Erick Mata", telefono: "5615464188", moto: "Dominar 400", motivo: "Meter scanner, revisar CDI" });
  d = datosDeCita({ summary: "Revisión CF250 - Meigan Merino" });
  assert.equal(d.nombre, "Meigan Merino");
  assert.equal(d.motivo, "Revisión CF250 - Meigan Merino");
  d = datosDeCita({ summary: "Jorge Muñoz", description: "**Vehículo:** Moto 280Z\nTeléfono: +52 1 55 2374 5730" });
  assert.deepEqual([d.nombre, d.moto, d.telefono], ["Jorge Muñoz", "Moto 280Z", "5523745730"]);
});

test("métricas: lo cobrado sale del Total o de los renglones", async () => {
  const { cobrado } = await import("../src/rutas/metricas.ts");
  assert.equal(cobrado("$1,200", null), 1200);
  assert.equal(cobrado(null, JSON.stringify([{ cant: "2", desc: "Balata", importe: "150" }, { cant: "", desc: "M.O.", importe: "$500", tipo: "mo" }])), 800);
  assert.equal(cobrado("", null), 0);
});

import { ahoraLocal, fechaLocal, html, pagina } from "../html.ts";
import { lista, refacciones, TIPOS } from "../formato.ts";
import { nombreEstado } from "../types.ts";
import { prohibido, type Ctx } from "../util.ts";
import { nombreMoto } from "./clientes.ts";

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const nombreMes = (ym: string) => `${MESES[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const pesos = (n: number) => "$" + Math.round(n).toLocaleString("es-MX");

function mesMas(ym: string, n: number): string {
  const d = new Date(`${ym}-15T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
}

/** Lo cobrado: el campo Total si es número; si no, la suma de los renglones (cantidad × precio). */
export function cobrado(total: string | null, refaccionesJson: string | null): number {
  const t = Number((total ?? "").replace(/[$\s,]/g, ""));
  if (total && isFinite(t)) return t;
  return refacciones(refaccionesJson).reduce((s, r) => {
    const p = Number((r.importe ?? "").replace(/[$\s,]/g, ""));
    const c = Number((r.cant ?? "").replace(/[\s,]/g, ""));
    return s + (isFinite(p) ? p * (isFinite(c) && c > 0 ? c : 1) : 0);
  }, 0);
}

type Fila = {
  id: number; estado: string; motivo: string; tipo: string | null; total: string | null; refacciones_json: string | null;
  mes_entrada: string; mes_salida: string | null; entrada: string | null; salida: string | null; cliente_id: number; cliente: string;
  marca: string | null; modelo: string | null; anio: string | null; mecanico: string | null; cliente_nuevo: number;
};

/** GET /metricas?mes=AAAA-MM — clientes atendidos, motos y lo cobrado por mes (solo admin). */
export async function metricas(c: Ctx): Promise<Response> {
  if (c.usuario.rol !== "admin") return prohibido();
  const hoy = ahoraLocal().slice(0, 7);
  const pedido = c.url.searchParams.get("mes") ?? "";
  const mes = /^\d{4}-\d{2}$/.test(pedido) ? pedido : hoy;
  const desde = mesMas(mes, -11);

  // Servicios que entraron o se entregaron en los últimos 12 meses (hasta el mes elegido).
  const { results } = await c.env.DB.prepare(
    `SELECT s.id, s.estado, s.motivo, s.tipo, s.total, s.refacciones_json, s.entrada, s.salida, s.cliente_id,
       substr(coalesce(s.entrada, s.creado), 1, 7) AS mes_entrada,
       CASE WHEN s.estado = 'entregada' THEN substr(coalesce(s.salida, s.entregado), 1, 7) END AS mes_salida,
       cl.nombre AS cliente, m.marca, m.modelo, m.anio, u.nombre AS mecanico,
       (SELECT MIN(s2.id) FROM servicios s2 WHERE s2.cliente_id = s.cliente_id) = s.id AS cliente_nuevo
     FROM servicios s JOIN clientes cl ON cl.id = s.cliente_id JOIN motos m ON m.id = s.moto_id
     LEFT JOIN usuarios u ON u.id = s.mecanico_id
     WHERE substr(coalesce(s.entrada, s.creado), 1, 7) BETWEEN ?1 AND ?2
        OR (s.estado = 'entregada' AND substr(coalesce(s.salida, s.entregado), 1, 7) BETWEEN ?1 AND ?2)
     ORDER BY coalesce(s.entrada, s.creado) DESC`,
  ).bind(desde, mes).all<Fila>();

  const delMes = results.filter((r) => r.mes_entrada === mes);
  const entregadas = results.filter((r) => r.mes_salida === mes);
  const ingreso = entregadas.reduce((s, r) => s + cobrado(r.total, r.refacciones_json), 0);
  const clientes = new Set(delMes.map((r) => r.cliente_id)).size;
  const nuevos = delMes.filter((r) => r.cliente_nuevo).length;

  const porTipo = TIPOS.map((t) => ({ nombre: t.nombre, n: delMes.filter((r) => lista(r.tipo).includes(t.id)).length })).filter((x) => x.n);
  const mecanicos = new Map<string, number>();
  for (const r of delMes) mecanicos.set(r.mecanico ?? "Sin asignar", (mecanicos.get(r.mecanico ?? "Sin asignar") ?? 0) + 1);

  const meses = Array.from({ length: 12 }, (_, i) => mesMas(mes, i - 11)).map((ym) => ({
    ym,
    motos: results.filter((r) => r.mes_entrada === ym).length,
    ingreso: results.filter((r) => r.mes_salida === ym).reduce((s, r) => s + cobrado(r.total, r.refacciones_json), 0),
  }));
  const maxMotos = Math.max(1, ...meses.map((m) => m.motos));

  const tarjeta = (valor: string | number, texto: string) => html`<div class="kpi"><div class="kpi-v">${valor}</div><div class="suave">${texto}</div></div>`;

  return pagina({
    titulo: "Métricas",
    usuario: c.usuario,
    activo: "metricas",
    cuerpo: html`<div class="acciones" style="justify-content:space-between;margin:0 0 12px">
        <h1 style="margin:0">Métricas de ${nombreMes(mes)}</h1>
        <div class="acciones" style="margin:0;gap:6px">
          <a class="btn sec" href="/metricas?mes=${mesMas(mes, -1)}">← ${nombreMes(mesMas(mes, -1))}</a>
          ${mes < hoy ? html`<a class="btn sec" href="/metricas?mes=${mesMas(mes, 1)}">${nombreMes(mesMas(mes, 1))} →</a>` : ""}
        </div>
      </div>
      <div class="kpis">
        ${tarjeta(delMes.length, "motos recibidas")}
        ${tarjeta(clientes, "clientes atendidos")}
        ${tarjeta(nuevos, "clientes nuevos")}
        ${tarjeta(entregadas.length, "motos entregadas")}
        ${tarjeta(pesos(ingreso), "cobrado en entregas")}
        ${tarjeta(entregadas.length ? pesos(ingreso / entregadas.length) : "—", "promedio por moto")}
      </div>

      <h2>Últimos 12 meses</h2>
      <div class="panel tabla"><table>
        <thead><tr><th>Mes</th><th>Motos recibidas</th><th style="text-align:right">Cobrado</th></tr></thead>
        <tbody>${meses.slice().reverse().map((m) => html`<tr>
          <td style="white-space:nowrap"><a href="/metricas?mes=${m.ym}">${nombreMes(m.ym)}</a></td>
          <td><div class="barra"><span style="width:${Math.round((m.motos / maxMotos) * 100)}%"></span><b>${m.motos}</b></div></td>
          <td style="text-align:right;white-space:nowrap">${m.ingreso ? pesos(m.ingreso) : "—"}</td></tr>`)}</tbody>
      </table></div>

      ${delMes.length ? html`<div class="fila" style="align-items:flex-start">
        <div><h2>Por tipo de servicio</h2><div class="panel">${porTipo.length ? porTipo.map((t) => html`<p style="margin:4px 0">${t.nombre}: <strong>${t.n}</strong></p>`) : html`<p class="suave" style="margin:0">Sin tipo capturado.</p>`}</div></div>
        <div><h2>Por mecánico</h2><div class="panel">${[...mecanicos].sort((a, b) => b[1] - a[1]).map(([n, k]) => html`<p style="margin:4px 0">${n}: <strong>${k}</strong></p>`)}</div></div>
      </div>` : ""}

      <h2>Clientes atendidos en ${nombreMes(mes)}</h2>
      <div class="panel tabla"><table>
        <thead><tr><th>Entrada</th><th>Cliente</th><th>Moto</th><th>Servicio</th><th>Estado</th><th style="text-align:right">Total</th></tr></thead>
        <tbody>
        ${delMes.length === 0 ? html`<tr><td colspan="6" class="suave">No se recibieron motos este mes.</td></tr>` : ""}
        ${delMes.map((r) => {
          const t = cobrado(r.total, r.refacciones_json);
          return html`<tr>
            <td style="white-space:nowrap" class="suave">${fechaLocal(r.entrada, false)}</td>
            <td><a href="/clientes/${r.cliente_id}">${r.cliente}</a>${r.cliente_nuevo ? html` <span class="etq">nuevo</span>` : ""}</td>
            <td>${nombreMoto(r)}</td>
            <td><a href="/servicios/${r.id}">#${r.id}</a> ${r.motivo}</td>
            <td>${nombreEstado(r.estado)}</td>
            <td style="text-align:right;white-space:nowrap">${t ? pesos(t) : "—"}</td></tr>`;
        })}
        </tbody>
      </table></div>
      <p class="suave" style="font-size:13px">"Cobrado" suma el Total de las motos entregadas en el mes (o, si no tiene Total, la suma de sus renglones). Las motos se cuentan en el mes en que entraron.</p>`,
  });
}

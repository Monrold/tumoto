import { html } from "./html.ts";
import { opc } from "./util.ts";

/** Campos de la hoja de servicio oficial de Tu Moto Taller. */

export const TIPOS = [
  { id: "mantenimiento", nombre: "Mantenimiento" },
  { id: "reparacion", nombre: "Reparación" },
  { id: "modificacion", nombre: "Modificación" },
] as const;

export const FUNCIONAMIENTO = [
  { id: "luces", nombre: "Luces" },
  { id: "tapon", nombre: "Tapón de gas" },
  { id: "mandos", nombre: "Mandos" },
  { id: "escape", nombre: "Escape" },
  { id: "llantas", nombre: "Llantas" },
  { id: "tablero", nombre: "Tablero" },
  { id: "tanque", nombre: "Tanque" },
  { id: "stop", nombre: "Stop" },
  { id: "direccionales", nombre: "Direccionales" },
  { id: "llave", nombre: "Llave" },
] as const;

export const GASOLINA = [
  { id: "E", nombre: "Reserva (E)" },
  { id: "1/4", nombre: "1/4" },
  { id: "1/2", nombre: "1/2" },
  { id: "3/4", nombre: "3/4" },
  { id: "F", nombre: "Lleno (F)" },
] as const;

export const RENGLONES_REFACCIONES = 10;

export interface Refaccion {
  cant: string;
  desc: string;
  importe: string;
}

export interface Recepcion {
  tipo: string | null;
  funcionamiento: string | null;
  gasolina: string | null;
  estetica: string | null;
}

export interface Repuve {
  repuve_estatus: string | null;
  repuve_fecha: string | null;
  repuve_folio: string | null;
}

export const lista = (v: string | null | undefined): string[] => (v ? v.split(",").filter(Boolean) : []);

export function leerRecepcion(f: Record<string, string>): Recepcion {
  const tipo = TIPOS.filter((t) => f[`tipo_${t.id}`] === "1").map((t) => t.id).join(",");
  const funcionamiento = FUNCIONAMIENTO.filter((x) => f[`fun_${x.id}`] === "1").map((x) => x.id).join(",");
  const gasolina = GASOLINA.some((g) => g.id === f.gasolina) ? f.gasolina : null;
  return { tipo: tipo || null, funcionamiento: funcionamiento || null, gasolina, estetica: opc(f.estetica) };
}

export function leerRefacciones(f: Record<string, string>): string | null {
  const filas: Refaccion[] = [];
  for (let i = 0; i < RENGLONES_REFACCIONES; i++) {
    const r = { cant: f[`ref_cant_${i}`] ?? "", desc: f[`ref_desc_${i}`] ?? "", importe: f[`ref_importe_${i}`] ?? "" };
    if (r.cant || r.desc || r.importe) filas.push(r);
  }
  return filas.length ? JSON.stringify(filas) : null;
}

export function refacciones(json: string | null | undefined, textoViejo?: string | null): Refaccion[] {
  if (json) {
    try {
      const v = JSON.parse(json);
      if (Array.isArray(v)) return v.map((r) => ({ cant: String(r.cant ?? ""), desc: String(r.desc ?? ""), importe: String(r.importe ?? "") }));
    } catch {
      /* ignorar */
    }
  }
  // Servicios capturados antes del formato oficial: un renglón por línea de texto.
  return (textoViejo ?? "").split("\n").map((l) => l.trim()).filter(Boolean).map((desc) => ({ cant: "", desc, importe: "" }));
}

export function leerRepuve(f: Record<string, string>): Repuve {
  return { repuve_estatus: opc(f.repuve_estatus), repuve_fecha: opc(f.repuve_fecha), repuve_folio: opc(f.repuve_folio) };
}

const casilla = (name: string, texto: string, marcado: boolean) =>
  html`<label class="casilla"><input type="checkbox" name="${name}" value="1" ${marcado ? "checked" : ""}> ${texto}</label>`;

export function camposRecepcion(v: Partial<Recepcion> = {}) {
  return html`${camposTipo(v)}${camposEstado(v)}`;
}

export function camposTipo(v: Partial<Recepcion> = {}) {
  const tipos = lista(v.tipo);
  return html`<fieldset class="grupo"><legend>Tipo de servicio</legend>
      <div class="casillas">${TIPOS.map((t) => casilla(`tipo_${t.id}`, t.nombre, tipos.includes(t.id)))}</div>
    </fieldset>`;
}

/** Cómo llega la moto: funcionamiento, gasolina y estética. */
export function camposEstado(v: Partial<Recepcion> = {}) {
  const fun = lista(v.funcionamiento);
  return html`<fieldset class="grupo"><legend>Funcionamiento de la moto al recibirla <span class="suave">(marca lo que sí funciona)</span></legend>
      <div class="casillas">${FUNCIONAMIENTO.map((x) => casilla(`fun_${x.id}`, x.nombre, fun.includes(x.id)))}</div>
    </fieldset>
    <div class="fila">
      <div><label for="gasolina">Nivel de gasolina</label><select id="gasolina" name="gasolina">
        <option value="">—</option>
        ${GASOLINA.map((g) => html`<option value="${g.id}" ${v.gasolina === g.id ? "selected" : ""}>${g.nombre}</option>`)}
      </select></div>
      <div style="grid-column:span 2"><label for="estetica">Descripción estética</label>
        <input id="estetica" name="estetica" value="${v.estetica ?? ""}" placeholder="Rayones, golpes, piezas rotas…"></div>
    </div>`;
}

export function camposRefacciones(filas: Refaccion[]) {
  const n = Math.max(RENGLONES_REFACCIONES, filas.length);
  return html`<div class="tabla"><table class="refacciones">
      <thead><tr><th style="width:70px">Cant.</th><th>Descripción</th><th style="width:110px">Importe</th></tr></thead>
      <tbody>
      ${Array.from({ length: Math.min(n, RENGLONES_REFACCIONES) }, (_, i) => {
        const r = filas[i] ?? { cant: "", desc: "", importe: "" };
        return html`<tr>
          <td><input name="ref_cant_${i}" value="${r.cant}" inputmode="numeric" aria-label="Cantidad renglón ${i + 1}"></td>
          <td><input name="ref_desc_${i}" value="${r.desc}" aria-label="Descripción renglón ${i + 1}"></td>
          <td><input name="ref_importe_${i}" value="${r.importe}" inputmode="decimal" aria-label="Importe renglón ${i + 1}" placeholder="$"></td>
        </tr>`;
      })}
      </tbody></table></div>`;
}

/** conNiv = false cuando el NIV ya se pide en los datos de la moto (al recibirla). */
export function camposRepuve(v: Partial<Repuve> & { niv?: string | null; placas?: string | null }, conNiv = true) {
  return html`<div class="fila">
      <div><label for="repuve_estatus">Estatus en REPUVE</label><input id="repuve_estatus" name="repuve_estatus" value="${v.repuve_estatus ?? ""}" placeholder="Sin reporte de robo"></div>
      ${conNiv ? html`<div><label for="niv">NIV</label><input id="niv" name="niv" value="${v.niv ?? ""}"></div>` : ""}
    </div>
    <div class="fila">
      <div><label for="repuve_fecha">Fecha de la consulta</label><input id="repuve_fecha" name="repuve_fecha" type="date" value="${v.repuve_fecha ?? ""}"></div>
      <div><label for="repuve_folio">Folio de la consulta</label><input id="repuve_folio" name="repuve_folio" value="${v.repuve_folio ?? ""}"></div>
    </div>`;
}

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type PDFImage, type RGB } from "pdf-lib";
import { LOGO_PNG_BASE64 } from "./logo.ts";
import { FUNCIONAMIENTO, TIPOS, importeRenglon, type Refaccion } from "./formato.ts";

export interface DatosHoja {
  folio: number;
  fecha: string;
  tipos: string[];
  cliente: string;
  email: string | null;
  direccion: string | null;
  telefono: string | null;
  telefono2: string | null;
  moto: string;
  funcionamiento: string[];
  gasolina: string | null;
  estetica: string | null;
  motivo: string;
  trabajo: string | null;
  km: string | null;
  mecanico: string | null;
  presupuesto: string | null;
  total: string | null;
  refacciones: Refaccion[];
  repuve: { estatus: string | null; placas: string | null; niv: string | null; fecha: string | null; folio: string | null };
  observaciones: { fecha: string; quien: string; texto: string }[];
  fotos: { bytes: ArrayBuffer; tipo: string }[];
  firmas?: { cliente: ArrayBuffer | null; encargado: ArrayBuffer | null };
  generadoPor: string;
  generado: string;
}

const AMARILLO = rgb(0.980, 0.800, 0.082);
const NEGRO = rgb(0.1, 0.1, 0.11);
const AZUL_TINTA = rgb(0.05, 0.18, 0.55); // lo que se llena, para distinguirlo del formato impreso
const GRIS = rgb(0.4, 0.4, 0.43);
const ALTO = 792;
const ANCHO = 612;

/** Las fuentes estándar de PDF solo traen caracteres WinAnsi (sí incluye acentos y ñ). */
export function limpio(t: string): string {
  return t
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/\r/g, "")
    .replace(/[^\n\x20-\x7E -ÿ]/g, "");
}

export function envolver(texto: string, fuente: PDFFont, tam: number, ancho: number): string[] {
  const lineas: string[] = [];
  for (const parrafo of limpio(texto).split("\n")) {
    let actual = "";
    for (const palabra of parrafo.split(/\s+/)) {
      const prueba = actual ? `${actual} ${palabra}` : palabra;
      if (fuente.widthOfTextAtSize(prueba, tam) <= ancho) actual = prueba;
      else {
        if (actual) lineas.push(actual);
        actual = palabra;
        while (fuente.widthOfTextAtSize(actual, tam) > ancho && actual.length > 1) {
          let corte = actual.length - 1;
          while (corte > 1 && fuente.widthOfTextAtSize(actual.slice(0, corte), tam) > ancho) corte--;
          lineas.push(actual.slice(0, corte));
          actual = actual.slice(corte);
        }
      }
    }
    lineas.push(actual);
  }
  return lineas;
}

/** Recorta un texto de una línea para que quepa en el ancho dado. */
function ajustar(t: string, fuente: PDFFont, tam: number, ancho: number): string {
  let s = limpio(t).replace(/\n/g, " ");
  if (fuente.widthOfTextAtSize(s, tam) <= ancho) return s;
  while (s.length > 1 && fuente.widthOfTextAtSize(s + "...", tam) > ancho) s = s.slice(0, -1);
  return s + "...";
}

/**
 * Coordenadas de la plantilla oficial (tamaño carta, en puntos, medidas desde ARRIBA de la hoja).
 * Salen de src/plantilla-hoja-servicio.pdf; si cambia el diseño, hay que ajustarlas aquí.
 */
const P = {
  tipo: { mantenimiento: 132, reparacion: 237, modificacion: 351, y: 119.5 },
  fecha: { x: 417, y: 123.5, ancho: 56 },
  folio: { x: 496, y: 122, ancho: 84 },
  datos: {
    nombre: { x: 100, y: 192.5, ancho: 270 },
    email: { x: 411, y: 192.5, ancho: 168 },
    direccion: { x: 107, y: 219, ancho: 263 },
    moto: { x: 416, y: 219, ancho: 163 },
    celular: { x: 95, y: 245.5, ancho: 275 },
    celular2: { x: 429, y: 245.5, ancho: 150 },
  },
  // Casillas de funcionamiento: centro = inicio de la etiqueta - 11.5
  funcionamiento: {
    luces: [40.5, 315.2], tapon: [99.7, 315.2], mandos: [192.4, 315.2], escape: [259, 315], llantas: [321, 315],
    tablero: [40.2, 358.4], tanque: [101.7, 358.6], stop: [171.5, 359.1], direccionales: [227.9, 358.9], llave: [323.5, 359.1],
  } as Record<string, [number, number]>,
  gasolina: { x: 398, y: 377 },
  estetica: { x: 466, y: 307, ancho: 112, alto: 60 },
  descripcion: { x: 35, y: 429, ancho: 539, alto: 76 },
  refacciones: { y0: 572.7, paso: 19.6, cant: [30, 43], desc: [79, 155], importe: [241, 58] },
  repuve: {
    estatus: { x: 324, y: 565, ancho: 232 },
    placas: { x: 362, y: 586.5, ancho: 193 },
    niv: { x: 362, y: 606, ancho: 193 },
    fecha: { x: 434, y: 628.5, ancho: 121 },
    folio: { x: 418, y: 648.5, ancho: 137 },
  },
  // Recuadros grises de firma (x, abajo del recuadro, ancho, alto máximo de la firma).
  // Recuadros de firma agrandados hacia arriba (el gris original mide solo 12.6 pt de alto): arriba, abajo, izquierda, derecha.
  firmas: {
    cliente: { arriba: 689, abajo: 712, x0: 425.9, x1: 558.7 },
    encargado: { arriba: 714.5, abajo: 737.5, x0: 425.9, x1: 558.7 },
  },
};

const esJpeg = (b: ArrayBuffer) => {
  const u = new Uint8Array(b, 0, Math.min(3, b.byteLength));
  return u[0] === 0xff && u[1] === 0xd8 && u[2] === 0xff;
};

/**
 * Deja en un PNG solo los bloques que hacen falta para dibujarlo (quita perfiles de color y metadatos).
 * Safari/iPhone guardan el canvas con perfil de color "Display P3", que la librería del PDF no siempre lee.
 */
export function soloLoEsencial(b: ArrayBuffer): Uint8Array {
  const u = new Uint8Array(b);
  const firmaPng = [137, 80, 78, 71, 13, 10, 26, 10];
  if (u.length < 8 || firmaPng.some((v, i) => u[i] !== v)) return u;
  const v = new DataView(b);
  const partes: Uint8Array[] = [u.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= u.length) {
    const largo = v.getUint32(i);
    const tipo = String.fromCharCode(u[i + 4], u[i + 5], u[i + 6], u[i + 7]);
    const fin = i + 12 + largo;
    if (fin > u.length) break;
    if (["IHDR", "PLTE", "tRNS", "IDAT", "IEND"].includes(tipo)) partes.push(u.subarray(i, fin));
    i = fin;
    if (tipo === "IEND") break;
  }
  const total = partes.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of partes) { out.set(p, o); o += p.length; }
  return out;
}

export async function hojaDeServicio(d: DatosHoja): Promise<Uint8Array> {
  // Import dinámico: la plantilla solo se carga cuando se genera una hoja.
  const { default: plantilla } = await import("./plantilla-hoja-servicio.pdf");
  const pdf = await PDFDocument.load(plantilla);
  pdf.setTitle(`Hoja de servicio #${d.folio} - Tu Moto Taller`);
  pdf.setAuthor("Tu Moto Taller");
  pdf.setCreator("App del taller Tu Moto Custom");
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const negrita = await pdf.embedFont(StandardFonts.HelveticaBold);
  const hoja = pdf.getPage(0);

  const escribir = (t: string | null | undefined, x: number, yArriba: number, ancho: number, tam = 9.5, fuente = normal, color: RGB = AZUL_TINTA) => {
    if (!t) return;
    hoja.drawText(ajustar(t, fuente, tam, ancho), { x, y: ALTO - yArriba, size: tam, font: fuente, color });
  };
  const palomita = (cx: number, cyArriba: number) => {
    const cy = ALTO - cyArriba;
    hoja.drawLine({ start: { x: cx - 4, y: cy + 0.5 }, end: { x: cx - 1, y: cy - 3 }, thickness: 1.8, color: AZUL_TINTA });
    hoja.drawLine({ start: { x: cx - 1, y: cy - 3 }, end: { x: cx + 5, y: cy + 5 }, thickness: 1.8, color: AZUL_TINTA });
  };

  // Encabezado: tipo, fecha y folio
  for (const t of TIPOS) if (d.tipos.includes(t.id)) palomita(P.tipo[t.id], P.tipo.y);
  escribir(d.fecha, P.fecha.x, P.fecha.y, P.fecha.ancho, 9);
  escribir(`Folio #${d.folio}`, P.folio.x, P.folio.y, P.folio.ancho, 11, negrita, NEGRO);

  // Datos generales
  escribir(d.cliente, P.datos.nombre.x, P.datos.nombre.y, P.datos.nombre.ancho);
  escribir(d.email, P.datos.email.x, P.datos.email.y, P.datos.email.ancho);
  escribir(d.direccion, P.datos.direccion.x, P.datos.direccion.y, P.datos.direccion.ancho);
  escribir(d.moto, P.datos.moto.x, P.datos.moto.y, P.datos.moto.ancho);
  escribir(d.telefono, P.datos.celular.x, P.datos.celular.y, P.datos.celular.ancho);
  escribir(d.telefono2, P.datos.celular2.x, P.datos.celular2.y, P.datos.celular2.ancho);

  // Funcionamiento, gasolina y estética
  for (const f of FUNCIONAMIENTO) {
    if (d.funcionamiento.includes(f.id)) {
      const [cx, cy] = P.funcionamiento[f.id];
      palomita(cx, cy);
    }
  }
  if (d.gasolina) escribir(`Gasolina: ${d.gasolina}`, P.gasolina.x, P.gasolina.y, 60, 7.5, negrita);
  if (d.estetica) {
    const lineas = envolver(d.estetica, normal, 7.5, P.estetica.ancho).slice(0, Math.floor(P.estetica.alto / 9));
    lineas.forEach((l, i) => escribir(l, P.estetica.x, P.estetica.y + i * 9, P.estetica.ancho, 7.5));
  }

  // Descripción del servicio
  const extras = [
    d.km ? `Km: ${d.km}` : "",
    d.mecanico ? `Mecánico: ${d.mecanico}` : "",
    d.presupuesto ? `Presupuesto: ${d.presupuesto}` : "",
    d.total ? `Total: ${d.total}` : "",
  ].filter(Boolean).join("   ·   ");
  const descripcion = [`Solicitud del cliente: ${d.motivo}`, d.trabajo ? `Trabajo realizado: ${d.trabajo}` : "", extras].filter(Boolean).join("\n");
  const tamDesc = 9;
  const maxLineas = Math.floor(P.descripcion.alto / (tamDesc + 2.5));
  let lineasDesc = envolver(descripcion, normal, tamDesc, P.descripcion.ancho);
  const descripcionCompleta = lineasDesc.length <= maxLineas;
  if (!descripcionCompleta) lineasDesc = [...lineasDesc.slice(0, maxLineas - 1), "(continúa en la siguiente página)"];
  lineasDesc.forEach((l, i) => escribir(l, P.descripcion.x, P.descripcion.y + i * (tamDesc + 2.5), P.descripcion.ancho, tamDesc));

  // Refacciones (10 renglones; si hay total y cabe, va en el siguiente renglón libre)
  const R = P.refacciones;
  const filas = d.refacciones.slice(0, 10);
  const sobran = d.refacciones.length > 10;
  if (sobran) filas[9] = { cant: "", desc: `+ ${d.refacciones.length - 9} más (ver siguiente página)`, importe: "" };
  filas.forEach((r, i) => {
    const y = R.y0 + i * R.paso + 13;
    escribir(r.cant, R.cant[0] + 3, y, R.cant[1] - 6, 9);
    escribir(r.tipo === "mo" ? `M.O.: ${r.desc}` : r.desc, R.desc[0] + 3, y, R.desc[1] - 6, 9);
    const imp = importeRenglon(r);
    if (imp) {
      const t = ajustar(imp.startsWith("$") ? imp : `$${imp}`, normal, 9, R.importe[1] - 6);
      hoja.drawText(t, { x: R.importe[0] + R.importe[1] - 4 - normal.widthOfTextAtSize(t, 9), y: ALTO - y, size: 9, font: normal, color: AZUL_TINTA });
    }
  });
  if (d.total && filas.length < 10) {
    const y = R.y0 + filas.length * R.paso + 13;
    escribir("TOTAL", R.desc[0] + 3, y, R.desc[1] - 6, 9, negrita);
    const t = ajustar(d.total.startsWith("$") ? d.total : `$${d.total}`, negrita, 9, R.importe[1] - 6);
    hoja.drawText(t, { x: R.importe[0] + R.importe[1] - 4 - negrita.widthOfTextAtSize(t, 9), y: ALTO - y, size: 9, font: negrita, color: AZUL_TINTA });
  }

  // REPUVE
  escribir(d.repuve.estatus, P.repuve.estatus.x, P.repuve.estatus.y, P.repuve.estatus.ancho);
  escribir(d.repuve.placas, P.repuve.placas.x, P.repuve.placas.y, P.repuve.placas.ancho);
  escribir(d.repuve.niv, P.repuve.niv.x, P.repuve.niv.y, P.repuve.niv.ancho);
  escribir(d.repuve.fecha, P.repuve.fecha.x, P.repuve.fecha.y, P.repuve.fecha.ancho);
  escribir(d.repuve.folio, P.repuve.folio.x, P.repuve.folio.y, P.repuve.folio.ancho);

  // Firmas hechas con el dedo en la app (recuadro gris más alto para que quepan)
  const GRIS_RECUADRO = rgb(241 / 255, 239 / 255, 238 / 255);
  // El gris original del cliente empieza más a la izquierda: se tapa ese pedazo para que ambos recuadros midan lo mismo.
  hoja.drawRectangle({ x: 404, y: ALTO - 711, width: P.firmas.cliente.x0 - 404, height: 14, color: rgb(1, 1, 1) });
  for (const quien of ["cliente", "encargado"] as const) {
    const caja = P.firmas[quien];
    hoja.drawRectangle({ x: caja.x0, y: ALTO - caja.abajo, width: caja.x1 - caja.x0, height: caja.abajo - caja.arriba, color: GRIS_RECUADRO });
    const bytes = d.firmas?.[quien];
    if (!bytes) continue;
    try {
      const img = esJpeg(bytes) ? await pdf.embedJpg(bytes) : await pdf.embedPng(soloLoEsencial(bytes));
      const anchoMax = caja.x1 - caja.x0 - 4, altoMax = caja.abajo - caja.arriba - 2;
      const escala = Math.min(anchoMax / img.width, altoMax / img.height);
      const w = img.width * escala, h = img.height * escala;
      hoja.drawImage(img, { x: caja.x0 + (caja.x1 - caja.x0 - w) / 2, y: ALTO - caja.abajo + (caja.abajo - caja.arriba - h) / 2, width: w, height: h });
    } catch (e) {
      console.error("Firma en PDF:", e);
    }
  }

  // Página de continuación: observaciones, lo que no cupo y fotos
  const imagenes: PDFImage[] = [];
  for (const f of d.fotos.slice(0, 6)) {
    try {
      imagenes.push(f.tipo === "image/png" ? await pdf.embedPng(f.bytes) : await pdf.embedJpg(f.bytes));
    } catch {
      /* formato no soportado (p. ej. HEIC o WebP): se omite del PDF */
    }
  }
  if (d.observaciones.length || !descripcionCompleta || sobran || imagenes.length) {
    await continuacion(pdf, d, { normal, negrita }, { descripcion: descripcionCompleta ? null : descripcion, refacciones: sobran ? d.refacciones : null, imagenes });
  }

  // Pie discreto en cada página
  const pags = pdf.getPages();
  pags.forEach((p, i) => {
    const pie = limpio(`Folio #${d.folio} · Generada ${d.generado} por ${d.generadoPor} · Página ${i + 1} de ${pags.length}`);
    p.drawText(pie, { x: 30, y: 8, size: 6.5, font: normal, color: GRIS });
  });

  return pdf.save();
}

async function continuacion(
  pdf: PDFDocument,
  d: DatosHoja,
  f: { normal: PDFFont; negrita: PDFFont },
  extra: { descripcion: string | null; refacciones: Refaccion[] | null; imagenes: PDFImage[] },
) {
  const M = 40;
  const util = ANCHO - M * 2;
  let pag: PDFPage = pdf.addPage([ANCHO, ALTO]);
  let y = 0;
  const logo = await pdf.embedPng(Uint8Array.from(atob(LOGO_PNG_BASE64), (ch) => ch.charCodeAt(0)));

  const encabezado = () => {
    pag.drawRectangle({ x: 0, y: ALTO - 64, width: ANCHO, height: 64, color: rgb(0, 0, 0) });
    pag.drawRectangle({ x: 0, y: ALTO - 68, width: ANCHO, height: 4, color: AMARILLO });
    const alto = 40;
    pag.drawImage(logo, { x: M, y: ALTO - 52, width: (logo.width / logo.height) * alto, height: alto });
    const t = `Hoja de servicio · Folio #${d.folio} (continuación)`;
    pag.drawText(t, { x: ANCHO - M - f.negrita.widthOfTextAtSize(t, 12), y: ALTO - 38, size: 12, font: f.negrita, color: rgb(1, 1, 1) });
    y = ALTO - 90;
  };
  const nueva = () => {
    pag = pdf.addPage([ANCHO, ALTO]);
    encabezado();
  };
  const espacio = (h: number) => {
    if (y - h < 40) nueva();
  };
  const seccion = (t: string) => {
    espacio(40);
    y -= 6;
    pag.drawText(limpio(t.toUpperCase()), { x: M, y, size: 9, font: f.negrita, color: NEGRO });
    y -= 5;
    pag.drawLine({ start: { x: M, y }, end: { x: ANCHO - M, y }, thickness: 1.5, color: AMARILLO });
    y -= 14;
  };
  const parrafo = (t: string, tam = 10, x = M, ancho = util) => {
    for (const l of envolver(t, f.normal, tam, ancho)) {
      espacio(tam + 4);
      pag.drawText(l, { x, y, size: tam, font: f.normal, color: NEGRO });
      y -= tam + 4;
    }
  };

  encabezado();
  if (extra.descripcion) {
    seccion("Descripción del servicio");
    parrafo(extra.descripcion);
  }
  if (extra.refacciones) {
    seccion("Refacciones utilizadas");
    for (const r of extra.refacciones) parrafo([r.cant && `${r.cant} ×`, r.tipo === "mo" ? `Mano de obra: ${r.desc}` : r.desc, r.importe && (Number(r.cant) > 1 ? `(c/u $${r.importe.replace(/^\$/, "")}) - ${importeRenglon(r)}` : `- ${importeRenglon(r)}`)].filter(Boolean).join(" "));
  }
  if (d.observaciones.length) {
    seccion("Observaciones del mecánico");
    for (const o of d.observaciones) {
      espacio(28);
      pag.drawText(limpio(`${o.fecha} · ${o.quien}`), { x: M, y, size: 8.5, font: f.negrita, color: GRIS });
      y -= 12;
      parrafo(o.texto, 10, M + 8, util - 8);
      y -= 4;
    }
  }
  if (extra.imagenes.length) {
    seccion("Fotos");
    const celda = (util - 12) / 2;
    const altoCelda = 200;
    extra.imagenes.forEach((img, i) => {
      if (i % 2 === 0) {
        espacio(altoCelda + 12);
        y -= altoCelda;
      }
      const e = Math.min(celda / img.width, altoCelda / img.height);
      const w = img.width * e, h = img.height * e;
      pag.drawImage(img, { x: M + (i % 2) * (celda + 12) + (celda - w) / 2, y: y + (altoCelda - h) / 2, width: w, height: h });
      if (i % 2 === 1 || i === extra.imagenes.length - 1) y -= 12;
    });
  }
}

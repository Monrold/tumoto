import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type PDFImage } from "pdf-lib";
import { TALLER } from "./taller.ts";
import { LOGO_PNG_BASE64 } from "./logo.ts";

export interface DatosHoja {
  folio: number;
  fechaIngreso: string;
  fechaEntrega: string | null;
  estado: string;
  cliente: string;
  telefono: string | null;
  moto: string;
  placas: string | null;
  color: string | null;
  km: string | null;
  mecanico: string | null;
  motivo: string;
  trabajo: string | null;
  refacciones: string | null;
  presupuesto: string | null;
  total: string | null;
  observaciones: { fecha: string; quien: string; texto: string }[];
  fotos: { bytes: ArrayBuffer; tipo: string }[];
  generadoPor: string;
  generado: string;
}

const AMARILLO = rgb(0.980, 0.800, 0.082);
const NEGRO_FONDO = rgb(0, 0, 0);
const GRIS = rgb(0.4, 0.4, 0.43);
const NEGRO = rgb(0.1, 0.1, 0.11);

/** Las fuentes estándar de PDF solo traen caracteres WinAnsi (sí incluye acentos y ñ). */
function limpio(t: string): string {
  return t
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/\r/g, "")
    .replace(/[^\n\x20-\x7E -ÿ]/g, "");
}

function envolver(texto: string, fuente: PDFFont, tam: number, ancho: number): string[] {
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

export async function hojaDeServicio(d: DatosHoja): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Hoja de servicio #${d.folio} - ${TALLER.nombre}`);
  pdf.setAuthor(TALLER.nombre);
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const negrita = await pdf.embedFont(StandardFonts.HelveticaBold);

  const ANCHO = 612, ALTO = 792, M = 48; // tamaño carta
  const util = ANCHO - M * 2;
  let pag: PDFPage = pdf.addPage([ANCHO, ALTO]);
  let y = ALTO - M;

  const nuevaPagina = () => {
    pag = pdf.addPage([ANCHO, ALTO]);
    y = ALTO - M;
  };
  const espacio = (h: number) => {
    if (y - h < M + 20) nuevaPagina();
  };
  const texto = (t: string, x: number, opts: { tam?: number; fuente?: PDFFont; color?: ReturnType<typeof rgb> } = {}) => {
    pag.drawText(limpio(t), { x, y, size: opts.tam ?? 10, font: opts.fuente ?? normal, color: opts.color ?? NEGRO });
  };
  const parrafo = (t: string, tam = 10, x = M, ancho = util) => {
    for (const l of envolver(t, normal, tam, ancho)) {
      espacio(tam + 4);
      texto(l, x, { tam });
      y -= tam + 4;
    }
  };
  const seccion = (titulo: string) => {
    espacio(40);
    y -= 10;
    texto(titulo.toUpperCase(), M, { tam: 9, fuente: negrita, color: NEGRO });
    y -= 5;
    pag.drawLine({ start: { x: M, y }, end: { x: ANCHO - M, y }, thickness: 1.5, color: AMARILLO });
    y -= 14;
  };

  // Encabezado: franja negra con el nombre en blanco y amarillo
  const ALTO_FRANJA = 78;
  pag.drawRectangle({ x: 0, y: ALTO - ALTO_FRANJA, width: ANCHO, height: ALTO_FRANJA, color: NEGRO_FONDO });
  pag.drawRectangle({ x: 0, y: ALTO - ALTO_FRANJA - 4, width: ANCHO, height: 4, color: AMARILLO });
  y = ALTO - 36;
  const logo = await pdf.embedPng(Uint8Array.from(atob(LOGO_PNG_BASE64), (ch) => ch.charCodeAt(0)));
  const altoLogo = 46;
  const anchoLogo = (logo.width / logo.height) * altoLogo;
  pag.drawImage(logo, { x: M, y: ALTO - 12 - altoLogo, width: anchoLogo, height: altoLogo });
  pag.drawText("CUSTOM", { x: M + anchoLogo + 8, y: ALTO - 52, size: 13, font: negrita, color: AMARILLO });
  const folio = `Hoja de servicio #${d.folio}`;
  pag.drawText(folio, { x: ANCHO - M - negrita.widthOfTextAtSize(folio, 13), y: y + 4, size: 13, font: negrita, color: AMARILLO });
  // Dirección y horario a la derecha, bajo el folio
  y -= 16;
  for (const l of [TALLER.direccion, [TALLER.telefono, TALLER.horario].filter(Boolean).join(" · ")].filter(Boolean)) {
    const t = limpio(l);
    const tam = 7.5;
    pag.drawText(t, { x: ANCHO - M - normal.widthOfTextAtSize(t, tam), y, size: tam, font: normal, color: rgb(0.8, 0.8, 0.82) });
    y -= 10;
  }
  y = ALTO - ALTO_FRANJA - 10;

  // Datos en dos columnas
  const pares: [string, string][] = [
    ["Cliente", d.cliente],
    ["Teléfono", d.telefono ?? "-"],
    ["Moto", d.moto],
    ["Placas / color", [d.placas, d.color].filter(Boolean).join(" · ") || "-"],
    ["Kilometraje", d.km ?? "-"],
    ["Mecánico", d.mecanico ?? "-"],
    ["Ingreso", d.fechaIngreso],
    [d.fechaEntrega ? "Entrega" : "Estado", d.fechaEntrega ?? d.estado],
  ];
  seccion("Datos");
  const colX = [M, M + util / 2];
  for (let i = 0; i < pares.length; i += 2) {
    espacio(16);
    for (let j = 0; j < 2 && i + j < pares.length; j++) {
      const [k, v] = pares[i + j];
      texto(`${k}:`, colX[j], { tam: 9, fuente: negrita, color: GRIS });
      const vx = colX[j] + 78;
      const linea = envolver(v, normal, 10, util / 2 - 84)[0] ?? "";
      texto(linea, vx, { tam: 10 });
    }
    y -= 16;
  }

  seccion("Lo que pidió el cliente / falla reportada");
  parrafo(d.motivo);
  if (d.trabajo) {
    seccion("Trabajo realizado");
    parrafo(d.trabajo);
  }
  if (d.refacciones) {
    seccion("Refacciones y materiales");
    parrafo(d.refacciones);
  }
  if (d.observaciones.length) {
    seccion("Observaciones del mecánico");
    for (const o of d.observaciones) {
      espacio(28);
      texto(`${o.fecha} · ${o.quien}`, M, { tam: 8.5, fuente: negrita, color: GRIS });
      y -= 12;
      parrafo(o.texto, 10, M + 8, util - 8);
      y -= 4;
    }
  }
  if (d.total || d.presupuesto) {
    seccion("Importe");
    if (d.presupuesto) {
      texto(`Presupuesto: ${d.presupuesto}`, M, { tam: 10 });
      y -= 16;
    }
    if (d.total) {
      espacio(20);
      texto(`Total: ${d.total}`, M, { tam: 13, fuente: negrita });
      y -= 18;
    }
  }

  seccion("Garantía");
  parrafo(TALLER.garantia, 9);

  // Firmas
  espacio(70);
  y -= 46;
  for (const [i, t] of ["Firma del cliente", "Recibió / entregó (taller)"].entries()) {
    const x = M + i * (util / 2 + 10);
    pag.drawLine({ start: { x, y: y + 12 }, end: { x: x + util / 2 - 20, y: y + 12 }, thickness: 0.7, color: GRIS });
    texto(t, x, { tam: 8.5, color: GRIS });
  }
  y -= 16;

  // Fotos (máximo 6, en cuadrícula de 2 columnas)
  const imagenes: PDFImage[] = [];
  for (const f of d.fotos.slice(0, 6)) {
    try {
      imagenes.push(f.tipo === "image/png" ? await pdf.embedPng(f.bytes) : await pdf.embedJpg(f.bytes));
    } catch {
      /* formato no soportado (p. ej. HEIC o WebP): se omite del PDF */
    }
  }
  if (imagenes.length) {
    nuevaPagina();
    texto(`Fotos · servicio #${d.folio}`, M, { tam: 13, fuente: negrita });
    y -= 20;
    const celda = (util - 12) / 2;
    const altoCelda = 200;
    imagenes.forEach((img, i) => {
      if (i % 2 === 0) {
        espacio(altoCelda + 12);
        y -= altoCelda;
      }
      const esc = Math.min(celda / img.width, altoCelda / img.height);
      const w = img.width * esc, h = img.height * esc;
      const x = M + (i % 2) * (celda + 12) + (celda - w) / 2;
      pag.drawImage(img, { x, y: y + (altoCelda - h) / 2, width: w, height: h });
      if (i % 2 === 1 || i === imagenes.length - 1) y -= 12;
    });
  }

  // Pie en cada página
  const pags = pdf.getPages();
  pags.forEach((p, i) => {
    const pie = limpio(`${TALLER.nombre} · Hoja de servicio #${d.folio} · Generada ${d.generado} por ${d.generadoPor} · Página ${i + 1} de ${pags.length}`);
    p.drawText(pie, { x: M, y: 24, size: 7.5, font: normal, color: GRIS });
  });

  return pdf.save();
}

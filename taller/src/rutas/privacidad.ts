import { html, pagina } from "../html.ts";

/** Página pública de privacidad (Google la pide para publicar la conexión OAuth). */
export function paginaPrivacidad(): Response {
  return pagina({
    titulo: "Aviso de privacidad",
    cuerpo: html`<div style="max-width:720px">
      <div style="text-align:center;margin:8px 0 18px"><img src="/logo.svg?v=2" alt="Tu Moto Custom" style="height:56px"></div>
      <h1>Aviso de privacidad · Tu Moto Custom Taller</h1>
      <p>Esta es la aplicación interna del taller Tu Moto Custom (Tecámac, Estado de México). Solo la usan el dueño y los mecánicos del taller, con usuario y contraseña.</p>
      <h2>Qué datos guardamos</h2>
      <p>Nombre y teléfono del cliente, datos de su moto, observaciones del servicio, fotos y videos de la moto, y la hoja de servicio. Se usan solo para dar el servicio y llevar el historial del cliente.</p>
      <h2>Conexión con Google</h2>
      <p>Si el taller conecta su cuenta de Google, la app solo <strong>lee</strong> el calendario de citas para compararlo con las motos que llegan, y guarda copias de las fotos y hojas de servicio en carpetas que la propia app crea en el Google Drive del taller. No lee otros archivos ni correos, y no comparte estos datos con nadie más.</p>
      <h2>Tus derechos</h2>
      <p>Puedes pedir ver, corregir o borrar tus datos escribiendo al taller por WhatsApp o en persona.</p>
      <p><a href="/login">Entrar a la app</a></p>
    </div>`,
  });
}

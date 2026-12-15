export interface Env {
  DB: D1Database;
  /** Fotos de las motos y PDFs generados. */
  ARCHIVOS: R2Bucket;
  /** Clave de un solo uso para crear la primera cuenta de admin en /setup. */
  SETUP_KEY?: string;
  /** Conexión con Google (Calendar y Drive). Se guardan como secretos en Cloudflare. */
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
}

export type Rol = "admin" | "mecanico";

export interface Usuario {
  id: number;
  nombre: string;
  usuario: string;
  rol: Rol;
  activo: number;
}

export const ESTADOS = [
  { id: "recibida", nombre: "Recibida" },
  { id: "diagnostico", nombre: "Diagnóstico" },
  { id: "espera", nombre: "Esperando refacciones / autorización" },
  { id: "reparacion", nombre: "En reparación" },
  { id: "lista", nombre: "Lista para entregar" },
  { id: "entregada", nombre: "Entregada" },
] as const;

export type Estado = (typeof ESTADOS)[number]["id"];

export function esEstado(v: unknown): v is Estado {
  return ESTADOS.some((e) => e.id === v);
}

export function nombreEstado(id: string): string {
  return ESTADOS.find((e) => e.id === id)?.nombre ?? id;
}


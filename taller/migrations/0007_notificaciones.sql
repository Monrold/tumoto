-- Notificaciones al celular (Web Push).
-- config: llaves VAPID que la app genera sola la primera vez (la privada nunca sale de la base).
CREATE TABLE IF NOT EXISTS config (
  clave TEXT PRIMARY KEY,
  valor TEXT NOT NULL
);

-- Un registro por celular/navegador donde alguien activó las notificaciones.
CREATE TABLE IF NOT EXISTS push_suscripciones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  endpoint TEXT NOT NULL UNIQUE,
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Lo que se avisa. El celular recibe un "toque" sin contenido y pide aquí lo pendiente.
CREATE TABLE IF NOT EXISTS notificaciones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  titulo TEXT NOT NULL,
  cuerpo TEXT,
  url TEXT,
  entregada INTEGER NOT NULL DEFAULT 0,
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS notificaciones_pendientes ON notificaciones (usuario_id, entregada);

-- Para avisar una sola vez que una entrega prometida ya va tarde.
ALTER TABLE servicios ADD COLUMN aviso_tarde INTEGER NOT NULL DEFAULT 0;

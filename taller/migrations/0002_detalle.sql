-- Etapa 2: observaciones del mecánico, fotos (R2) y documentos PDF (hoja de servicio).

ALTER TABLE servicios ADD COLUMN trabajo_realizado TEXT;
ALTER TABLE servicios ADD COLUMN refacciones TEXT;
ALTER TABLE servicios ADD COLUMN total TEXT;

CREATE TABLE observaciones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  servicio_id INTEGER NOT NULL REFERENCES servicios(id) ON DELETE CASCADE,
  usuario_id INTEGER REFERENCES usuarios(id),
  texto TEXT NOT NULL,
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_observaciones_servicio ON observaciones(servicio_id);

CREATE TABLE fotos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  servicio_id INTEGER NOT NULL REFERENCES servicios(id) ON DELETE CASCADE,
  usuario_id INTEGER REFERENCES usuarios(id),
  r2_key TEXT NOT NULL UNIQUE,
  tipo TEXT NOT NULL,
  tamano INTEGER NOT NULL,
  nota TEXT,
  drive_file_id TEXT,
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_fotos_servicio ON fotos(servicio_id);

CREATE TABLE documentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  servicio_id INTEGER NOT NULL REFERENCES servicios(id) ON DELETE CASCADE,
  usuario_id INTEGER REFERENCES usuarios(id),
  tipo TEXT NOT NULL DEFAULT 'hoja_servicio',
  nombre TEXT NOT NULL,
  r2_key TEXT NOT NULL UNIQUE,
  drive_file_id TEXT,
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_documentos_servicio ON documentos(servicio_id);

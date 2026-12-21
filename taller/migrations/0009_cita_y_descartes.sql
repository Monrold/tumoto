-- Liga cada servicio con la cita del Calendar de la que salió (si salió de una).
ALTER TABLE servicios ADD COLUMN cita_id TEXT;
CREATE INDEX IF NOT EXISTS idx_servicios_cita ON servicios(cita_id);

-- Citas que se quitaron de "Por recibir" porque el cliente no llegó.
CREATE TABLE IF NOT EXISTS citas_descartadas (
  evento_id TEXT PRIMARY KEY,
  usuario_id INTEGER REFERENCES usuarios(id),
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);

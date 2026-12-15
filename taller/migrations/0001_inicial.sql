-- Etapa 1: usuarios (admin / mecánico), sesiones, clientes, motos, servicios y bitácora.

CREATE TABLE usuarios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL,
  usuario TEXT NOT NULL UNIQUE COLLATE NOCASE,
  hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  rol TEXT NOT NULL DEFAULT 'mecanico' CHECK (rol IN ('admin', 'mecanico')),
  activo INTEGER NOT NULL DEFAULT 1,
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE sesiones (
  token_hash TEXT PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  expira TEXT NOT NULL
);
CREATE INDEX idx_sesiones_usuario ON sesiones(usuario_id);

CREATE TABLE clientes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL,
  telefono TEXT,
  email TEXT,
  notas TEXT,
  drive_folder_id TEXT,
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_clientes_nombre ON clientes(nombre);
CREATE INDEX idx_clientes_telefono ON clientes(telefono);

CREATE TABLE motos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  marca TEXT,
  modelo TEXT,
  anio TEXT,
  placas TEXT,
  color TEXT,
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_motos_cliente ON motos(cliente_id);

CREATE TABLE servicios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id),
  moto_id INTEGER NOT NULL REFERENCES motos(id),
  motivo TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'recibida',
  mecanico_id INTEGER REFERENCES usuarios(id),
  km TEXT,
  presupuesto TEXT,
  fecha_promesa TEXT,
  creado_por INTEGER REFERENCES usuarios(id),
  creado TEXT NOT NULL DEFAULT (datetime('now')),
  actualizado TEXT NOT NULL DEFAULT (datetime('now')),
  entregado TEXT
);
CREATE INDEX idx_servicios_estado ON servicios(estado);
CREATE INDEX idx_servicios_cliente ON servicios(cliente_id);

-- Registro de quién hace qué.
CREATE TABLE bitacora (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER REFERENCES usuarios(id),
  accion TEXT NOT NULL,
  servicio_id INTEGER,
  cliente_id INTEGER,
  detalle TEXT,
  fecha TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_bitacora_servicio ON bitacora(servicio_id);
CREATE INDEX idx_bitacora_fecha ON bitacora(fecha);

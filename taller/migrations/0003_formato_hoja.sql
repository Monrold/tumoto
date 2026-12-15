-- Campos de la hoja de servicio oficial del taller.

ALTER TABLE clientes ADD COLUMN direccion TEXT;
ALTER TABLE clientes ADD COLUMN telefono2 TEXT;

ALTER TABLE motos ADD COLUMN niv TEXT;

-- Tipo: lista separada por comas de mantenimiento, reparacion, modificacion.
ALTER TABLE servicios ADD COLUMN tipo TEXT;
-- Funcionamiento al recibir: lista separada por comas de lo que funciona bien.
ALTER TABLE servicios ADD COLUMN funcionamiento TEXT;
ALTER TABLE servicios ADD COLUMN gasolina TEXT;
ALTER TABLE servicios ADD COLUMN estetica TEXT;
-- Refacciones en renglones: JSON [{"cant":"1","desc":"Bujía","importe":"120"}]
ALTER TABLE servicios ADD COLUMN refacciones_json TEXT;
ALTER TABLE servicios ADD COLUMN repuve_estatus TEXT;
ALTER TABLE servicios ADD COLUMN repuve_fecha TEXT;
ALTER TABLE servicios ADD COLUMN repuve_folio TEXT;

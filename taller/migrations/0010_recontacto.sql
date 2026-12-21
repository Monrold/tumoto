-- Etapa "Recontacto": las citas marcadas "No llegó" se guardan con sus datos para volver a contactar.
ALTER TABLE citas_descartadas ADD COLUMN titulo TEXT;
ALTER TABLE citas_descartadas ADD COLUMN dia TEXT;
ALTER TABLE citas_descartadas ADD COLUMN nombre TEXT;
ALTER TABLE citas_descartadas ADD COLUMN telefono TEXT;
ALTER TABLE citas_descartadas ADD COLUMN moto TEXT;
ALTER TABLE citas_descartadas ADD COLUMN resuelta INTEGER NOT NULL DEFAULT 0;

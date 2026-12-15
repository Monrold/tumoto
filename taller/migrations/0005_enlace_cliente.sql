-- Enlace privado para que el cliente vea las fotos y videos de su servicio (se manda por WhatsApp).
ALTER TABLE servicios ADD COLUMN enlace_cliente TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS servicios_enlace_cliente ON servicios (enlace_cliente);

-- Firmas con el dedo en la hoja de servicio (PNG en R2) y Drive ordenado por mes.
ALTER TABLE servicios ADD COLUMN firma_cliente TEXT;
ALTER TABLE servicios ADD COLUMN firma_encargado TEXT;
-- 1 = la carpeta del servicio ya está en Drive dentro de su carpeta del mes.
ALTER TABLE servicios ADD COLUMN drive_por_mes INTEGER NOT NULL DEFAULT 0;

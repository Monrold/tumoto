-- Horario de la moto (hora local de México, formato "AAAA-MM-DDTHH:MM"):
--   entrada      = cuándo llegó la moto al taller
--   hora_promesa = hora de entrega prometida (fecha_promesa sigue siendo el día)
--   salida       = cuándo se entregó de verdad
ALTER TABLE servicios ADD COLUMN entrada TEXT;
ALTER TABLE servicios ADD COLUMN hora_promesa TEXT;
ALTER TABLE servicios ADD COLUMN salida TEXT;
UPDATE servicios SET entrada = strftime('%Y-%m-%dT%H:%M', creado, '-6 hours') WHERE entrada IS NULL;
UPDATE servicios SET salida = strftime('%Y-%m-%dT%H:%M', entregado, '-6 hours') WHERE salida IS NULL AND entregado IS NOT NULL;

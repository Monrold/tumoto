-- De qué parte del servicio es cada foto o video: cómo llegó la moto (recepción) o el servicio realizado.
ALTER TABLE fotos ADD COLUMN etapa TEXT NOT NULL DEFAULT 'servicio';
UPDATE fotos SET etapa = 'recepcion' WHERE nota = 'Al recibir la moto';

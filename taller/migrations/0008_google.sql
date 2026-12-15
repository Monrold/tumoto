-- Google Drive: carpeta de cada servicio dentro de la carpeta del cliente.
-- (clientes.drive_folder_id, fotos.drive_file_id y documentos.drive_file_id ya existían)
ALTER TABLE servicios ADD COLUMN drive_folder_id TEXT;

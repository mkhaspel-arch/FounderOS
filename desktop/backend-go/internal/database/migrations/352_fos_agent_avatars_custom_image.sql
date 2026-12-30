-- Optional custom raster artwork (square data URL, <= 128 KB) per agent avatar.
ALTER TABLE fos_agent_avatars
  ADD COLUMN IF NOT EXISTS custom_image text
  CHECK (
    custom_image IS NULL OR (
      length(custom_image) <= 131072
      AND custom_image ~ '^data:image/(png|webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$'
    )
  );

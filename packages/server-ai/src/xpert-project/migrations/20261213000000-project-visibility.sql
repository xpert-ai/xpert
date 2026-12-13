-- Existing projects remain private. Do not import earlier experimental share links.
ALTER TABLE xpert_project ADD COLUMN IF NOT EXISTS "isPublic" boolean NOT NULL DEFAULT false;

/* xpert-migration
{ "phase": "after-sync", "mode": "transactional", "dependsOn": [] }
*/
ALTER TABLE copilot ADD COLUMN IF NOT EXISTS visibility varchar;

-- Existing providers keep their scope even if a creator is recorded.
UPDATE copilot SET visibility = CASE WHEN "organizationId" IS NULL THEN 'tenant' ELSE 'organization' END
WHERE visibility IS NULL;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CHK_copilot_visibility' AND conrelid = 'copilot'::regclass) THEN
    ALTER TABLE copilot ADD CONSTRAINT "CHK_copilot_visibility" CHECK (
      visibility IS NULL
    OR (visibility = 'private' AND "tenantId" IS NOT NULL AND "organizationId" IS NOT NULL AND "createdById" IS NOT NULL)
    OR (visibility = 'organization' AND "organizationId" IS NOT NULL)
    OR (visibility = 'tenant' AND "organizationId" IS NULL)
    );
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS "IDX_copilot_private_creator"
  ON copilot ("tenantId", "organizationId", "createdById") WHERE visibility = 'private';

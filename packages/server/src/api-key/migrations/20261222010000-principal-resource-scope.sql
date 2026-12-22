/* xpert-migration {"phase":"after-sync"} */
-- Stop all old issuers and workers before applying. The executor owns the transaction.
-- api_key is SQL-managed so ORM synchronization cannot drop the old columns before retirement.
CREATE TABLE IF NOT EXISTS api_key (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "tenantId" uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
    "organizationId" uuid REFERENCES organization(id) ON UPDATE CASCADE ON DELETE CASCADE,
    "userId" uuid NOT NULL REFERENCES "user"(id),
    "createdById" uuid REFERENCES "user"(id) ON DELETE RESTRICT,
    "updatedById" uuid REFERENCES "user"(id) ON DELETE RESTRICT,
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "updatedAt" timestamptz NOT NULL DEFAULT now(),
    token varchar NOT NULL,
    name varchar,
    prefix varchar(20),
    "validUntil" timestamptz,
    "revokedAt" timestamptz,
    "lastUsedAt" timestamptz,
    "resourceScope" jsonb
);

CREATE TABLE api_key_retirement (
    id uuid PRIMARY KEY,
    "tenantId" uuid,
    "organizationId" uuid,
    "createdById" uuid,
    "createdAt" timestamptz,
    "retiredAt" timestamptz NOT NULL DEFAULT now()
);

LOCK TABLE api_key IN ACCESS EXCLUSIVE MODE;
-- No tokens, hashes or derived identity bindings are copied to the audit table.
INSERT INTO api_key_retirement (id, "tenantId", "organizationId", "createdById", "createdAt")
SELECT id, "tenantId", "organizationId", "createdById", "createdAt" FROM api_key;

UPDATE secret_token AS session
SET "validUntil" = now()
FROM api_key_retirement AS retired
WHERE session."entityId" = retired.id::text
  AND (session.type = 'api_key' OR session.type IS NULL)
  AND session."validUntil" > now();

DELETE FROM api_key AS credential USING api_key_retirement AS retired WHERE credential.id = retired.id;
DROP INDEX IF EXISTS "IDX_api_key_personal_token";
DROP INDEX IF EXISTS "IDX_a0595444915142a72c34914d28";
ALTER TABLE api_key
    DROP COLUMN IF EXISTS type,
    DROP COLUMN IF EXISTS "entityId",
    ADD COLUMN IF NOT EXISTS "resourceScope" jsonb,
    ADD COLUMN IF NOT EXISTS prefix varchar(20),
    ADD COLUMN IF NOT EXISTS "revokedAt" timestamptz,
    ADD COLUMN IF NOT EXISTS "lastUsedAt" timestamptz,
    ALTER COLUMN "userId" SET NOT NULL,
    ALTER COLUMN "tenantId" SET NOT NULL,
    ADD CONSTRAINT "CHK_api_key_scope" CHECK (
        "resourceScope" IS NULL OR jsonb_typeof("resourceScope") = 'object'
    ),
    ADD CONSTRAINT "CHK_api_key_storage" CHECK (
        (prefix IS NULL AND token ~ '^sk-x-[A-Za-z0-9_-]{100}$')
        OR (prefix IS NOT NULL AND prefix ~ '^sk-user-[A-Za-z0-9_-]{8}$'
            AND token ~ '^[a-f0-9]{64}$' AND "organizationId" IS NULL AND "resourceScope" IS NULL)
    );

-- TypeORM may have created these before SQL ownership was adopted. The paired check verifies their definitions.
CREATE UNIQUE INDEX IF NOT EXISTS "IDX_api_key_token" ON api_key (token);
CREATE INDEX IF NOT EXISTS "IDX_api_key_user" ON api_key ("tenantId", "organizationId", "userId");
CREATE INDEX IF NOT EXISTS "IDX_api_key_scope" ON api_key ("tenantId", "organizationId", "resourceScope");

CREATE TABLE IF NOT EXISTS agent_plugin_publication (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "tenantId" uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
    "organizationId" uuid REFERENCES organization(id) ON DELETE CASCADE,
    "createdById" uuid REFERENCES "user"(id), "updatedById" uuid REFERENCES "user"(id),
    "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now(),
    "scopeKey" varchar NOT NULL, "requestId" uuid NOT NULL,
    "requestDigest" varchar NOT NULL, digest varchar NOT NULL,
    "userId" uuid NOT NULL, "projectId" uuid NOT NULL, "xpertId" uuid NOT NULL,
    directory varchar NOT NULL, status varchar NOT NULL, receipt jsonb,
    CONSTRAINT agent_plugin_publication_state CHECK (
        (status = 'pending' AND receipt IS NULL) OR (status = 'published' AND receipt IS NOT NULL)
    ),
    CONSTRAINT agent_plugin_publication_scope CHECK ("scopeKey" = coalesce("organizationId"::text, '_tenant'))
);
CREATE UNIQUE INDEX IF NOT EXISTS agent_plugin_publication_request
    ON agent_plugin_publication ("tenantId", "scopeKey", "requestId");

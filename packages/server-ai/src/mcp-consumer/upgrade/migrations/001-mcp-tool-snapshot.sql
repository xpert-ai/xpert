ALTER TABLE xpert_toolset ADD COLUMN IF NOT EXISTS "mcpToolSnapshot" jsonb;

-- Some development installations used a separate table. Carry forward only usable
-- versions and binding scope. Never overwrite a later upgrade or delete source data.
DO $$
BEGIN
    IF to_regclass('mcp_tool_review') IS NOT NULL THEN
        UPDATE xpert_toolset AS t
        SET "mcpToolSnapshot" = jsonb_build_object(
            'target', r.snapshot->'target',
            'tools', COALESCE((
                SELECT jsonb_object_agg(name, jsonb_build_object(
                    'hash', CASE WHEN r.snapshot->'pending' ? name THEN NULL ELSE r.snapshot->'approved'->name->'hash' END,
                    'explicit', COALESCE((r.snapshot->'approved'->name->>'explicit')::boolean,
                        NOT (COALESCE(r.snapshot->'legacyPending', '[]'::jsonb) ? name))
                ))
                FROM jsonb_object_keys((r.snapshot->'approved') || (r.snapshot->'pending')) AS keys(name)
            ), '{}'::jsonb)
        )
        FROM mcp_tool_review AS r
        WHERE t.id = r."toolsetId" AND t."tenantId" = r."tenantId"
          AND t."organizationId" = r."organizationId" AND t."workspaceId" = r."workspaceId"
          AND t."mcpToolSnapshot" IS NULL;
    END IF;
END $$;

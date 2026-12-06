import { DataSource } from 'typeorm'
import { z } from 'zod'
import { visibleMessages, scopeValues, type TreeScope } from './messages'
import type { TreePage } from './schema'

const row = z.object({
    id: z.string(),
    title: z.string(),
    messageId: z.string(),
    outputKind: z.string(),
    resourceType: z.enum(['artifact', 'workspace_file', 'url']),
    versionId: z.string().nullable(),
    updatedAt: z.coerce.date()
})
export async function readTreeOutputs(
    db: DataSource,
    scope: TreeScope,
    cursor: string | undefined,
    limit: number
): Promise<TreePage> {
    // Only explicit successful contributions are outputs. Keep exact artifact versions distinct and never infer from project files.
    const rows = z.array(row).parse(
        await db.query(
            `${visibleMessages}, contributions AS (
        SELECT m.id AS "messageId", m."updatedAt", output.value AS output,
            (output.value->'resource'->>'type') || ':' || COALESCE(output.value->'resource'->>'artifactId', output.value->'resource'->>'workspacePath', output.value->'resource'->>'url')
                || ':' || COALESCE(output.value->'resource'->>'artifactVersionId', '') AS identity
        FROM visible m CROSS JOIN LATERAL jsonb_array_elements(
            CASE WHEN jsonb_typeof(m."taskSummary"::jsonb->'outputs') = 'array' THEN m."taskSummary"::jsonb->'outputs' ELSE '[]'::jsonb END
        ) output(value)
        WHERE m."taskSummary"::jsonb->>'version' = '1' AND m.role = 'ai'
            AND COALESCE(output.value->>'status', 'success') = 'success'
            AND output.value->'resource'->>'type' IN ('artifact', 'workspace_file', 'url')
            AND length(output.value->>'title') > 0 AND length(output.value->>'kind') > 0
    ), unique_outputs AS (
        SELECT DISTINCT ON (identity) md5(identity) AS id, "messageId", "updatedAt", output
        FROM contributions WHERE identity IS NOT NULL ORDER BY identity, "updatedAt" DESC, "messageId" DESC
    ) SELECT id, output->>'title' AS title, "messageId", "updatedAt", output->>'kind' AS "outputKind",
        output->'resource'->>'type' AS "resourceType", output->'resource'->>'artifactVersionId' AS "versionId"
        FROM unique_outputs WHERE ($5::text IS NULL OR id < $5) ORDER BY id DESC LIMIT $6`,
            [...scopeValues(scope), cursor ?? null, limit + 1]
        )
    )
    const items = rows.slice(0, limit).map(({ versionId, ...item }) => ({
        ...item,
        kind: 'output' as const,
        expandable: false,
        updatedAt: item.updatedAt.toISOString(),
        ...(versionId ? { versionId } : {})
    }))
    return { items, nextCursor: rows.length > limit ? items.at(-1)!.id : null, coverage: 'recorded_outputs' }
}

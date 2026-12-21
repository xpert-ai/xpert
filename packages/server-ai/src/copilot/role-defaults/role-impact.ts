import { LlmDefaultRole, ModelFeature } from '@xpert-ai/contracts'
import type { AssistantCapabilityProviderRegistry } from '@xpert-ai/plugin-sdk'
import { z } from 'zod/v3'

// Only published heads participate. Child agents without a binding follow their owner.
// Tenant changes skip local overrides, including legacy shared connections unless explicitly inherited.
export const impactSql = `WITH heads AS (
    SELECT id,"organizationId",options,
        options #>> '{modelSelection,defaultModelRole}' AS role
    FROM xpert
    WHERE "tenantId"=$1 AND ($2::text IS NULL OR "organizationId"::text=$2::text)
        AND "deletedAt" IS NULL AND latest IS NOT FALSE AND "publishAt" IS NOT NULL
), followers AS (
    SELECT "organizationId", role, true AS owner,
        options #>> '{templateDefinition,manifest,execution,modelFeatures}' AS features,
        options #>> '{assistantCapabilities,selected}' AS capabilities
    FROM heads WHERE role IS NOT NULL
    UNION ALL
    SELECT h."organizationId",coalesce(a.options->>'defaultModelRole',h.role),false,null,null
    FROM xpert_agent a JOIN heads h ON a."teamId"=h.id
    WHERE a."tenantId"=$1 AND a."copilotModelId" IS NULL
      AND (h.role IS NOT NULL OR a.options->>'defaultModelRole' IS NOT NULL)
)
SELECT f.role,f.owner,f.features,f.capabilities,count(*)::int AS total
FROM followers f
LEFT JOIN copilot_role_default d ON d."tenantId"=$1 AND d."scopeKey"=f."organizationId"::text AND d.role=f.role
WHERE $2::text IS NOT NULL OR f."organizationId" IS NULL OR d.mode='inherit' OR (
    d.mode IS NULL AND NOT EXISTS (
      SELECT 1 FROM copilot c JOIN copilot_model m ON c."copilotModelId"=m.id AND m."tenantId"=$1
      WHERE c."tenantId"=$1 AND c."organizationId"=f."organizationId" AND c.role::text=f.role
        AND c.enabled AND c."deletedAt" IS NULL
        AND (c.visibility IS NULL OR c.visibility IN ('organization','tenant')) AND m.model IS NOT NULL
    )
)
GROUP BY f.role,f.owner,f.features,f.capabilities`

type Row = { role: string; owner: boolean; features: string | null; capabilities: string | null; total: number }
const features = z.array(z.nativeEnum(ModelFeature))
const keys = z.array(z.string())
function array(value: string | null) {
    try {
        return JSON.parse(value ?? '[]')
    } catch {
        return []
    }
}
export function roleImpact(rows: Row[], registry?: AssistantCapabilityProviderRegistry) {
    const providers = registry?.list() ?? []
    const empty = () => ({ assistants: 0, agents: 0, required: new Set<ModelFeature>() })
    const result: Record<LlmDefaultRole, ReturnType<typeof empty>> = {
        primary: empty(),
        secondary: empty(),
        reasoning: empty()
    }
    for (const row of rows) {
        if (row.role !== 'primary' && row.role !== 'secondary' && row.role !== 'reasoning') continue
        const group = result[row.role]
        if (!row.owner) {
            group.agents += row.total
            continue
        }
        group.assistants += row.total
        for (const feature of features.catch([]).parse(array(row.features))) group.required.add(feature)
        const selected = keys.catch([]).parse(array(row.capabilities))
        for (const provider of providers)
            if (selected.includes(provider.key))
                for (const feature of provider.requiredModelFeatures ?? []) group.required.add(feature)
    }
    return result
}

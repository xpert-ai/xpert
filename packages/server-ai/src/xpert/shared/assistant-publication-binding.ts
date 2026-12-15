import type { WhereExpressionBuilder } from 'typeorm'

/** Shared live predicate for the 'publication' alias. The domain must also join the actual dependency. */
export function requireAssistantPublication(
    query: WhereExpressionBuilder,
    binding: { assistantId: string; tenantId: string; organizationId: string | null }
) {
    query
        .andWhere('publication.id = :assistantId', { assistantId: binding.assistantId })
        .andWhere('publication."tenantId" = :tenantId', { tenantId: binding.tenantId })
        .andWhere('publication."organizationId" IS NOT DISTINCT FROM :organizationId', {
            organizationId: binding.organizationId
        })
        .andWhere('publication.latest = true AND publication.active IS DISTINCT FROM false')
        .andWhere('publication."publishAt" IS NOT NULL AND publication."deletedAt" IS NULL')
        .andWhere(`COALESCE(publication.app::jsonb ->> 'enabled', 'false') = 'true'`)
        .andWhere(`COALESCE(publication.app::jsonb ->> 'public', 'false') = 'true'`)
}

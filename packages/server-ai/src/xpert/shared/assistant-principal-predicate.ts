import { UserType } from '@xpert-ai/contracts'

/** Catalog constraint for an Assistant's own published resources, including disabled principals. */
export function assistantPrincipalPredicate(alias: string, active = true) {
    const base = `principal."tenantId" = :tenantId AND principal."userId" = :userId`
    if (!active) return `EXISTS (SELECT 1 FROM xpert principal WHERE ${base})`
    return `EXISTS (SELECT 1 FROM xpert principal
        INNER JOIN "user" principal_user ON principal_user.id = principal."userId"
            AND principal_user."tenantId" = principal."tenantId" AND principal_user."isActive" = true
            AND principal_user."deletedAt" IS NULL AND principal_user.type = '${UserType.COMMUNICATION}'
        INNER JOIN organization principal_org ON principal_org.id = principal."organizationId"
            AND principal_org."tenantId" = principal."tenantId" AND principal_org."isActive" = true
        WHERE ${base} AND principal."organizationId" = :organizationId
            AND principal.latest = true AND principal.active = true AND principal."publishAt" IS NOT NULL
            AND ${alias}."userId" = principal."userId" AND ${alias}.active = true)`
}

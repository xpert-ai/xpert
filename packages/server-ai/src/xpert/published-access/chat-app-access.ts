// Authentication runs before RequestContext. Use the persisted scope here and share
// the channel predicates with post-authentication published Assistant queries.
import type { TEnterpriseH5TokenScope } from '@xpert-ai/contracts'
import type { DataSource, SelectQueryBuilder } from 'typeorm'

type AppQuery = Pick<SelectQueryBuilder<object>, 'andWhere'>

export function applyPublicChatAppFilter(qb: AppQuery, workbench = false) {
    qb.andWhere(`COALESCE((xpert.app)::jsonb ->> 'enabled', 'false') = 'true'`).andWhere(
        `COALESCE((xpert.app)::jsonb ->> 'public', 'false') = 'true'`
    )
    // Revoke existing anonymous chat grants as soon as the owner switches to display only.
    if (!workbench)
        qb.andWhere(`COALESCE((xpert.app)::jsonb -> 'publicWorkbenchOnly', 'false'::jsonb) = 'false'::jsonb`)
}

export function applyEnterpriseChatAppFilter(qb: AppQuery, scope: TEnterpriseH5TokenScope) {
    qb.andWhere(`COALESCE((xpert.app)::jsonb ->> 'enabled', 'false') = 'true'`)
        .andWhere(
            `COALESCE(jsonb_extract_path_text((xpert.app)::jsonb, 'channels', :enterpriseH5Platform, 'enabled'), 'false') = 'true'`,
            { enterpriseH5Platform: scope.platform }
        )
        .andWhere(
            `jsonb_extract_path_text((xpert.app)::jsonb, 'channels', :enterpriseH5Platform, 'integrationId') = :enterpriseH5IntegrationId`,
            { enterpriseH5Platform: scope.platform, enterpriseH5IntegrationId: scope.integrationId }
        )
}

function publishedApp(database: DataSource, tenantId: string, xpertId: string) {
    return database
        .createQueryBuilder()
        .select('xpert.id', 'id')
        .from('xpert', 'xpert')
        .where('xpert.id = :xpertId', { xpertId })
        .andWhere('xpert."tenantId" = :tenantId', { tenantId })
        .andWhere('xpert."publishAt" IS NOT NULL')
}

export async function hasPublicChatApp(
    database: DataSource,
    tenantId: string,
    organizationId: string | null,
    xpertId: string,
    workbench = false
) {
    const qb = publishedApp(database, tenantId, xpertId)
        .andWhere('xpert."organizationId" IS NOT DISTINCT FROM :organizationId', { organizationId })
        .andWhere('xpert.latest = true')
        .andWhere('xpert.active IS DISTINCT FROM false')
        .andWhere('xpert."deletedAt" IS NULL')
    applyPublicChatAppFilter(qb, workbench)
    return !!(await qb.getRawOne())
}

export async function hasEnterpriseChatApp(
    database: DataSource,
    tenantId: string,
    organizationId: string,
    xpertId: string,
    scope: TEnterpriseH5TokenScope
) {
    const qb = publishedApp(database, tenantId, xpertId).andWhere('xpert."organizationId" = :organizationId', {
        organizationId
    })
    applyEnterpriseChatAppFilter(qb, scope)
    return !!(await qb.getRawOne())
}

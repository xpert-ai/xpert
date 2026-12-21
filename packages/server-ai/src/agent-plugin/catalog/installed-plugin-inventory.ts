// Keep version/scope precedence intact before paging; template snapshots and images are page details.
import { In, Raw, type Repository } from 'typeorm'
import type { AgentPluginXpertExtension } from '@xpert-ai/contracts'
import type { AgentPluginPackage } from '../persistence/agent-plugin.entity'
import { visibleAgentPluginScopes, type AgentPluginScope } from '../shared/agent-plugin-scope'

export type InstalledPluginInventoryPackage = Pick<
    AgentPluginPackage,
    'id' | 'tenantId' | 'organizationId' | 'createdAt' | 'digest'
> & {
    descriptor: {
        name: string
        description?: string
        extension?: Pick<AgentPluginXpertExtension, 'role' | 'connectors'> & {
            interface?: Pick<NonNullable<AgentPluginXpertExtension['interface']>, 'displayName' | 'description'>
        }
    }
}

export function readInstalledPluginInventory(repository: Repository<AgentPluginPackage>, scope: AgentPluginScope) {
    return repository
        .createQueryBuilder('pkg')
        .select([
            'pkg.id AS "id"',
            'pkg.tenantId AS "tenantId"',
            'pkg.organizationId AS "organizationId"',
            'pkg.createdAt AS "createdAt"',
            'pkg.digest AS "digest"'
        ])
        .addSelect(
            `jsonb_strip_nulls(jsonb_build_object(
                'name', pkg.descriptor->'name',
                'description', pkg.descriptor->'description'
            )) || jsonb_build_object(
                'extension', jsonb_strip_nulls(jsonb_build_object(
                    'role', pkg.descriptor->'extension'->'role',
                    'interface', jsonb_build_object(
                        'displayName', pkg.descriptor->'extension'->'interface'->'displayName',
                        'description', pkg.descriptor->'extension'->'interface'->'description'
                    )
                )) || CASE WHEN pkg.descriptor->'extension' ? 'connectors'
                    THEN jsonb_build_object('connectors', pkg.descriptor->'extension'->'connectors')
                    ELSE '{}'::jsonb END
            )`,
            'descriptor'
        )
        .where(visibleAgentPluginScopes(scope))
        .getRawMany<InstalledPluginInventoryPackage>()
}

export function readInstalledPluginDetails(
    repository: Repository<AgentPluginPackage>,
    scope: AgentPluginScope,
    ids: string[],
    contribution?: 'appConfig' | 'templates' | 'project'
): Promise<AgentPluginPackage[]> {
    if (!ids.length) return Promise.resolve([])
    const id = In([...new Set(ids)])
    const filter =
        contribution === 'project'
            ? {
                  descriptor: Raw(
                      (alias) =>
                          `(jsonb_exists(${alias}, 'pipelineTemplates') OR jsonb_exists(${alias}, 'projectApps') OR jsonb_exists(jsonb_extract_path(${alias}, 'extension'), 'projectTypes'))`
                  )
              }
            : contribution
              ? { descriptor: Raw((alias) => `jsonb_exists(${alias}, :contribution)`, { contribution }) }
              : {}
    return repository.find({
        where: visibleAgentPluginScopes(scope).map((where) => ({ ...where, id, ...filter })),
        ...(contribution === 'project' ? { order: { createdAt: 'DESC' as const, id: 'ASC' as const } } : {})
    })
}

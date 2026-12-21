import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs'
import { AgentPluginInstallationsService } from '../../../installations/agent-plugin-installations.service'
import { ListAgentPluginProjectTypesQuery, type InstalledProjectType } from '../list-project-types.query'
import type { AgentPluginProjectType } from '@xpert-ai/contracts'

function title(value: AgentPluginProjectType['title']) {
    return typeof value === 'string' ? value : { ...value, en_US: value.en_US }
}

@QueryHandler(ListAgentPluginProjectTypesQuery)
export class ListAgentPluginProjectTypesHandler implements IQueryHandler<ListAgentPluginProjectTypesQuery> {
    constructor(private readonly installations: AgentPluginInstallationsService) {}

    async execute(query = new ListAgentPluginProjectTypesQuery()): Promise<InstalledProjectType[]> {
        const result: InstalledProjectType[] = []
        const current = query.read
            ? (await this.installations.projectCatalog(query.read)).current
            : await this.installations.installedCatalog()
        for (const { binding, pkg } of current) {
            if (!binding.enabled) continue
            const descriptor = pkg.descriptor
            const application = descriptor.appConfig
                ? { pluginName: `agent-plugin/${descriptor.name}`, appName: descriptor.name }
                : {}
            for (const type of descriptor.extension?.projectTypes ?? []) {
                result.push({
                    ...application,
                    applicationKey: `agent-plugin/${descriptor.name}`,
                    projectTypeKey: type.key,
                    applicationTitle: descriptor.extension?.interface?.displayName ?? descriptor.name,
                    title: title(type.title),
                    binding: { kind: 'project' }
                })
            }
            // Existing application-owned types retain their identity and can coexist with standalone types.
            for (const { declaration } of descriptor.projectApps ?? []) {
                result.push({
                    ...application,
                    applicationKey: `agent-plugin/${descriptor.name}:${declaration.key}`,
                    projectTypeKey: declaration.projectType.key,
                    applicationTitle: title(declaration.title),
                    title: title(declaration.projectType.title),
                    binding: { kind: 'project' }
                })
            }
        }
        return result
    }
}

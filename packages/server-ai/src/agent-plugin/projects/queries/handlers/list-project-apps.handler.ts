import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs'
import { AgentPluginInstallationsService } from '../../../installations/agent-plugin-installations.service'
import { assertAgentPluginStorage } from '../../../packages/agent-plugin-storage-error'
import { ListAgentProjectAppsQuery, type InstalledProjectApp } from '../list-project-apps.query'

@QueryHandler(ListAgentProjectAppsQuery)
export class ListAgentProjectAppsHandler implements IQueryHandler<ListAgentProjectAppsQuery> {
    constructor(private readonly installations: AgentPluginInstallationsService) {}
    async execute(query: ListAgentProjectAppsQuery): Promise<InstalledProjectApp[]> {
        const result: InstalledProjectApp[] = []
        const current = query.read
            ? (await this.installations.projectCatalog(query.read)).current
            : await this.installations.installedCatalog()
        for (const { binding, pkg } of current) {
            if (!binding.enabled || !pkg.descriptor.projectApps?.length) continue
            if (query.verifyFiles) await assertAgentPluginStorage(pkg)
            for (const app of pkg.descriptor.projectApps)
                result.push({
                    packageName: pkg.descriptor.name,
                    reference: {
                        bindingId: binding.id,
                        version: binding.version,
                        digest: pkg.digest,
                        key: app.declaration.key
                    },
                    app
                })
        }
        return result
    }
}

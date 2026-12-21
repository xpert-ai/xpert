import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { AgentPluginInstallationsService } from '../../../installations/agent-plugin-installations.service'
import { assertAgentPluginStorage, withVerifiedAgentPluginRead } from '../../../packages/agent-plugin-storage-error'
import { containedPath } from '../../../packages/agent-plugin-path'
import type { ResolvedApplication } from '../../../../plugin-resource/application/loaded-applications'
import { agentPluginApplication } from '../../agent-plugin-application'
import { ListAgentPluginApplicationsQuery } from '../list-applications.query'

const imageTypes: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.gif': 'image/gif',
    '.webp': 'image/webp'
}

@QueryHandler(ListAgentPluginApplicationsQuery)
export class ListAgentPluginApplicationsHandler implements IQueryHandler<ListAgentPluginApplicationsQuery> {
    constructor(private readonly installations: AgentPluginInstallationsService) {}

    async execute(query: ListAgentPluginApplicationsQuery): Promise<ResolvedApplication[]> {
        if (query.target && !query.target.pluginName.startsWith('agent-plugin/')) return []
        const packageName = query.target?.pluginName.slice('agent-plugin/'.length)
        const result: ResolvedApplication[] = []
        const catalog = packageName
            ? await this.installations.installedCatalog(undefined, packageName)
            : await this.installations.installedCatalog(undefined, undefined, 'appConfig')
        for (const { binding, pkg } of catalog) {
            if (!binding.enabled) continue
            const application = agentPluginApplication(pkg.descriptor, query.scope)
            if (
                !application ||
                (query.target &&
                    (application.pluginName !== query.target.pluginName ||
                        application.appName !== query.target.appName))
            )
                continue
            try {
                await assertAgentPluginStorage(pkg)
                if (query.resolveImages && application.config.presentation?.screenshots?.length) {
                    const screenshots = await withVerifiedAgentPluginRead(pkg, () =>
                        Promise.all(
                            application.config.presentation.screenshots.map(async (image) => {
                                if (image.startsWith('https://')) return image
                                const bytes = await readFile(await containedPath(pkg.rootPath, image))
                                return `data:${imageTypes[extname(image)]};base64,${bytes.toString('base64')}`
                            })
                        )
                    )
                    application.config = {
                        ...application.config,
                        presentation: { ...application.config.presentation, screenshots }
                    }
                }
            } catch (error) {
                if (query.target) throw error
                continue
            }
            result.push({
                source: 'agent-plugin',
                application,
                marketplace: { tags: [] },
                pluginVersion: pkg.digest,
                templateId: application.templateId,
                templateVersion: pkg.digest
            })
        }
        return result
    }
}

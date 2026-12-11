import { Injectable } from '@nestjs/common'
import { agentPipelineTemplateReferenceSchema, type AgentPipelineTemplateReference } from '@xpert-ai/contracts'
import { AgentPluginInstallationsService } from '../installations/agent-plugin-installations.service'
import { assertAgentPluginStorage, readVerifiedAgentPluginFile } from '../packages/agent-plugin-storage-error'
import { projectAppConflict } from '../projects/project-errors'

@Injectable()
export class AgentPipelineTemplateResources {
    constructor(private readonly installations: AgentPluginInstallationsService) {}
    async resolve(value: AgentPipelineTemplateReference, workspaceId?: string) {
        const reference = agentPipelineTemplateReferenceSchema.parse(value)
        const resolved = await this.installations.reference(
            { bindingId: reference.bindingId, version: reference.version },
            workspaceId
        )
        if (!resolved || resolved.pkg.digest !== reference.digest)
            throw projectAppConflict('TEMPLATE_VERSION_UNAVAILABLE')
        await assertAgentPluginStorage(resolved.pkg)
        const template = resolved.pkg.descriptor.pipelineTemplates?.find(
            ({ declaration }) => declaration.key === reference.key
        )
        if (!template || template.contentDigest !== reference.contentDigest)
            throw projectAppConflict('TEMPLATE_COMPONENT_UNAVAILABLE')
        return { packageName: resolved.pkg.descriptor.name, reference, template, pkg: resolved.pkg }
    }
    async read(reference: AgentPipelineTemplateReference, path: string) {
        const { template, pkg } = await this.resolve(reference)
        if (path !== 'plugin.json' && !template.files.includes(path))
            throw projectAppConflict('TEMPLATE_FILE_NOT_DECLARED')
        return readVerifiedAgentPluginFile(pkg, path)
    }
}

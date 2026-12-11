import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs'
import { AgentPluginInstallationsService } from '../../../installations/agent-plugin-installations.service'
import { assertTemplateConfiguration } from '../../template-configuration'
import { AgentPipelineTemplateResources } from '../../template-resources.service'
import { RetainAgentPipelineTemplateCommand } from '../retain-pipeline-template.command'

@CommandHandler(RetainAgentPipelineTemplateCommand)
export class RetainAgentPipelineTemplateHandler implements ICommandHandler<RetainAgentPipelineTemplateCommand> {
    constructor(
        private readonly resources: AgentPipelineTemplateResources,
        private readonly installations: AgentPluginInstallationsService
    ) {}
    async execute({ reference, configuration }: RetainAgentPipelineTemplateCommand) {
        const resolved = await this.resources.resolve(reference)
        if (configuration) assertTemplateConfiguration(resolved, configuration)
        await this.installations.retainReference({ bindingId: reference.bindingId, version: reference.version })
    }
}

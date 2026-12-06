import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs'
import { AgentPluginInstallationsService } from '../../../installations/agent-plugin-installations.service'
import { AgentProjectRuntime } from '../../project-runtime.service'
import { RetainAgentProjectAppCommand } from '../retain-project-app.command'

@CommandHandler(RetainAgentProjectAppCommand)
export class RetainAgentProjectAppHandler implements ICommandHandler<RetainAgentProjectAppCommand> {
    constructor(
        private readonly runtime: AgentProjectRuntime,
        private readonly installations: AgentPluginInstallationsService
    ) {}
    async execute(command: RetainAgentProjectAppCommand) {
        const { reference } = await this.runtime.app(command.reference)
        await this.installations.retainReference({ bindingId: reference.bindingId, version: reference.version })
    }
}

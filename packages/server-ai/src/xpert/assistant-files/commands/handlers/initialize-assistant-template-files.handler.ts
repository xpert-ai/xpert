import { Inject } from '@nestjs/common'
import { CommandBus, CommandHandler, ICommandHandler } from '@nestjs/cqrs'
import { VOLUME_CLIENT, type VolumeClient } from '../../../../shared/volume'
import { initializeTemplateFiles } from '../../../../shared/volume/initialize-template-files'
import { InitializeAssistantTemplateFilesCommand, ResolveAssistantFileAccessCommand } from '../index'

@CommandHandler(InitializeAssistantTemplateFilesCommand)
export class InitializeAssistantTemplateFilesHandler implements ICommandHandler<InitializeAssistantTemplateFilesCommand> {
    constructor(
        private readonly commands: CommandBus,
        @Inject(VOLUME_CLIENT) private readonly volumes: VolumeClient
    ) {}
    async execute(command: InitializeAssistantTemplateFilesCommand) {
        const access = await this.commands.execute(
            new ResolveAssistantFileAccessCommand(command.assistantId, 'write', command.entry)
        )
        if (access.initialFiles) await initializeTemplateFiles(this.volumes.resolve(access.scope), access.initialFiles)
    }
}

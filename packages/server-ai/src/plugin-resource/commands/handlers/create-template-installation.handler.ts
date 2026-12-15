import { CommandHandler, ICommandHandler } from '@nestjs/cqrs'
import { CreateTemplateInstallationCommand } from '../create-template-installation.command'
import { TemplateInstallationService } from '../../template-installation/template-installation.service'
import {
    templateInstallationInputSchema,
    type InstallationInput
} from '../../template-installation/template-installation.schema'

@CommandHandler(CreateTemplateInstallationCommand)
export class CreateTemplateInstallationHandler implements ICommandHandler<CreateTemplateInstallationCommand> {
    constructor(private readonly installations: TemplateInstallationService) {}

    async execute(command: CreateTemplateInstallationCommand) {
        const input = templateInstallationInputSchema.parse(command.input)
        return this.installations.create(input as InstallationInput, command.approved)
    }
}

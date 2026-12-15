import { CommandHandler, ICommandHandler } from '@nestjs/cqrs'
import { RetryTemplateInstallationCommand } from '../retry-template-installation.command'
import { TemplateInstallationService } from '../../template-installation/template-installation.service'

@CommandHandler(RetryTemplateInstallationCommand)
export class RetryTemplateInstallationHandler implements ICommandHandler<RetryTemplateInstallationCommand> {
    constructor(private readonly installations: TemplateInstallationService) {}

    execute({ id, keyPrefix, reviewed }: RetryTemplateInstallationCommand) {
        return this.installations.retryForSource(id, keyPrefix, reviewed)
    }
}

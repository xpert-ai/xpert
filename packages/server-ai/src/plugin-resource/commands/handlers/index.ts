import { CreateTemplateInstallationHandler } from './create-template-installation.handler'
import { RetryTemplateInstallationHandler } from './retry-template-installation.handler'

export const CommandHandlers = [CreateTemplateInstallationHandler, RetryTemplateInstallationHandler]

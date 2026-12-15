import { GetTemplateInstallationHandler } from './get-template-installation.handler'
import { PreviewTemplateInstallationHandler } from './preview-template-installation.handler'
import { GetInstalledAssistantStatusHandler } from './get-installed-assistant-status.handler'
import { ListPluginResourceComponentStatesHandler } from './list-component-states.handler'

export const QueryHandlers = [
    ListPluginResourceComponentStatesHandler,
    GetTemplateInstallationHandler,
    PreviewTemplateInstallationHandler,
    GetInstalledAssistantStatusHandler
]

import { CommandHandlers as AssistantFileCommandHandlers } from '../../assistant-files/commands/handlers/index'
import { AdmittedXpertChatHandler } from './admitted-chat.handler'
import { GetRuntimeCapabilitiesHandler } from '../../runtime-capabilities/get-runtime-capabilities.handler'
import { XpertArchiveHandler } from './archive.handler'
import { XpertRestoreArchivedHandler } from './restore-archived.handler'
import { XpertCreateHandler } from './create.handler'
import { XpertDelIntegrationHandler } from './del-integration.handler'
import { XpertDeleteExportedTemplateHandler } from './delete-exported-template.handler'
import { XpertDeleteHandler } from './delete.handler'
import { XpertEnqueueTriggerDispatchHandler } from './enqueue-trigger-dispatch.handler'
import { XpertExecuteHandler } from './execute.handler'
import { XpertExportDiagramHandler } from './export-diagram.handler'
import { XpertExportHandler } from './export.handler'
import { XpertExportTemplateHandler } from './export-template.handler'
import { XpertImportHandler } from './import.handler'
import { XpertPublishIntegrationHandler } from './publish-integration.handler'
import { XpertPublishTriggersHandler } from './publish-triggers.handler'
import { XpertPublishHandler } from './publish.handler'
import { ResolveAssistantApiKeyUserHandler } from './resolve-assistant-api-key-user.handler'
import { XpertSyncTemplateHandler } from './sync-template.handler'

export const CommandHandlers = [
    ...AssistantFileCommandHandlers,
    ResolveAssistantApiKeyUserHandler,
    GetRuntimeCapabilitiesHandler,
    XpertCreateHandler,
    XpertArchiveHandler,
    XpertRestoreArchivedHandler,
    XpertDeleteHandler,
    XpertEnqueueTriggerDispatchHandler,
    XpertPublishHandler,
    XpertPublishTriggersHandler,
    AdmittedXpertChatHandler,
    XpertExecuteHandler,
    XpertImportHandler,
    XpertExportHandler,
    XpertExportTemplateHandler,
    XpertDeleteExportedTemplateHandler,
    XpertPublishIntegrationHandler,
    XpertDelIntegrationHandler,
    XpertExportDiagramHandler,
    XpertSyncTemplateHandler
]

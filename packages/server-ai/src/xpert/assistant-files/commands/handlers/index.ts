import { InitializeAssistantTemplateFilesHandler } from './initialize-assistant-template-files.handler'
import { ResolveAssistantFileAccessBatchHandler } from './resolve-assistant-file-access-batch.handler'
import { ResolveAssistantFileAccessHandler } from './resolve-assistant-file-access.handler'

export const CommandHandlers = [
    InitializeAssistantTemplateFilesHandler,
    ResolveAssistantFileAccessBatchHandler,
    ResolveAssistantFileAccessHandler
]

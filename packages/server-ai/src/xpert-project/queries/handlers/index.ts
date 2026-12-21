import { ListAssistantProjectsHandler } from './list-assistant-projects.handler'
import { ResolvePublicProjectHandler } from './resolve-public-project.handler'
import { ReadConversationAttemptTargetHandler } from './conversation-attempt-target.handler'
import { ReadConversationTasksHandler } from './conversation-tasks.handler'
import { ResolveProjectDeliveryBindingHandler } from './resolve-project-delivery-binding.handler'
import { ListProjectDeliveryBindingsHandler } from './list-project-delivery-bindings.handler'
import { ResolveProjectDeliveryAssistantHandler } from './resolve-project-delivery-assistant.handler'
import { ResolveProjectDeliveryWorkHandler } from './resolve-project-delivery-work.handler'
import { ReadProjectPipelineOperationHandler } from './read-project-pipeline-operation.handler'

import { ReadPipelineResultHandler } from './read-pipeline-result.handler'

import { ReadPipelineNotificationHandler, ReadPipelineNotificationsHandler } from './read-pipeline-notification.handler'
import { PipelineTemplateProjectsHandler } from './pipeline-template-projects.handler'

export const QueryHandlers = [
    ListAssistantProjectsHandler,
    ResolvePublicProjectHandler,
    PipelineTemplateProjectsHandler,
    ReadPipelineNotificationHandler,
    ReadPipelineNotificationsHandler,
    ReadPipelineResultHandler,
    ReadProjectPipelineOperationHandler,
    ReadConversationAttemptTargetHandler,
    ReadConversationTasksHandler,
    ListProjectDeliveryBindingsHandler,
    ResolveProjectDeliveryBindingHandler,
    ResolveProjectDeliveryAssistantHandler,
    ResolveProjectDeliveryWorkHandler
]

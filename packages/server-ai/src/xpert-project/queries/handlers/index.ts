import { ReadConversationAttemptTargetHandler } from './conversation-attempt-target.handler'
import { ReadConversationTasksHandler } from './conversation-tasks.handler'
import { ResolveProjectDeliveryBindingHandler } from './resolve-project-delivery-binding.handler'
import { ListProjectDeliveryBindingsHandler } from './list-project-delivery-bindings.handler'
import { ResolveProjectDeliveryAssistantHandler } from './resolve-project-delivery-assistant.handler'
import { ResolveProjectDeliveryWorkHandler } from './resolve-project-delivery-work.handler'

export const QueryHandlers = [
    ReadConversationAttemptTargetHandler,
    ReadConversationTasksHandler,
    ListProjectDeliveryBindingsHandler,
    ResolveProjectDeliveryBindingHandler,
    ResolveProjectDeliveryAssistantHandler,
    ResolveProjectDeliveryWorkHandler
]

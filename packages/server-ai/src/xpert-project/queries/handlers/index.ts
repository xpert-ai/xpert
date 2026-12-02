import { ResolveProjectDeliveryBindingHandler } from './resolve-project-delivery-binding.handler'
import { ListProjectDeliveryBindingsHandler } from './list-project-delivery-bindings.handler'
import { ResolveProjectDeliveryAssistantHandler } from './resolve-project-delivery-assistant.handler'
import { ResolveProjectDeliveryWorkHandler } from './resolve-project-delivery-work.handler'

export const QueryHandlers = [
    ListProjectDeliveryBindingsHandler,
    ResolveProjectDeliveryBindingHandler,
    ResolveProjectDeliveryAssistantHandler,
    ResolveProjectDeliveryWorkHandler
]

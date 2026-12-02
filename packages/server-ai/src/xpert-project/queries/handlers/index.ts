import { ResolveProjectDeliveryBindingHandler } from './resolve-project-delivery-binding.handler'
import { ResolveProjectDeliveryAssistantHandler } from './resolve-project-delivery-assistant.handler'
import { ResolveProjectDeliveryWorkHandler } from './resolve-project-delivery-work.handler'

export const QueryHandlers = [
    ResolveProjectDeliveryBindingHandler,
    ResolveProjectDeliveryAssistantHandler,
    ResolveProjectDeliveryWorkHandler
]

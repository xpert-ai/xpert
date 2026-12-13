import { AuthorizationModule } from '@xpert-ai/server-core'
import { AssistantPolicy } from './assistant.policy'

export const aiAuthorization = AuthorizationModule.forRoot([AssistantPolicy])

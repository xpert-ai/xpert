import { AuthorizationModule } from '@xpert-ai/server-core'
import { AssistantPolicy } from './assistant.policy'
import { ProjectPolicy } from './project.policy'

export const aiAuthorization = AuthorizationModule.forRoot([AssistantPolicy, ProjectPolicy])

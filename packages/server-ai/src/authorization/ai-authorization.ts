import { AuthorizationModule } from '@xpert-ai/server-core'
import { KnowledgebaseKeyPolicy, WorkspaceKeyPolicy } from './api-key.policy'
import { AssistantPolicy } from './assistant.policy'
import { ProjectPolicy } from './project.policy'
import { SandboxServicePolicy } from './sandbox-service.policy'

export const aiAuthorization = AuthorizationModule.forRoot([
    AssistantPolicy,
    ProjectPolicy,
    SandboxServicePolicy,
    WorkspaceKeyPolicy,
    KnowledgebaseKeyPolicy
])

import { ForbiddenException, Injectable } from '@nestjs/common'
import { SecretTokenBindingType, XpertTypeEnum } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { getRequestAuthorization, isPublicVisitorSession } from '@xpert-ai/server-core'
import { DataSource } from 'typeorm'
import { AssistantOperations } from '../../authorization/assistant-operations'
import { ProjectAssistantRuntimeAuthorizationService } from '../../authorization/project-assistant-runtime.service'
import { redactSensitiveText } from '../../shared/redact-sensitive-text'
import { PublishedXpertAccessService } from '../../xpert/published-access/index'
import { XpertProjectFeatureGuard } from '../../xpert-project/guards/project-feature.guard'
import {
    publicAssistantConversations,
    publicAssistantTranscript
} from '../../xpert-project/services/public-assistant-conversations'

@Injectable()
export class PublicProjectHistoryService {
    constructor(
        private readonly database: DataSource,
        private readonly projects: ProjectAssistantRuntimeAuthorizationService,
        private readonly assistants: PublishedXpertAccessService,
        private readonly feature: XpertProjectFeatureGuard
    ) {}

    async list(projectId: string) {
        const { scope, ownerId, presentation } = await this.access(projectId)
        if (!presentation.historyAvailable) return { ...presentation, items: [] }
        const items = await publicAssistantConversations(this.database.manager, scope)
        await this.recheck(projectId, ownerId)
        return { ...presentation, items }
    }

    async messages(projectId: string, conversationId: string) {
        const { scope, ownerId, presentation } = await this.access(projectId, conversationId)
        if (!presentation.historyAvailable) throw new ForbiddenException()
        const result = await publicAssistantTranscript(this.database.manager, scope, conversationId)
        await this.recheck(projectId, ownerId, conversationId)
        return result
    }

    private async recheck(projectId: string, previousOwner: string, conversationId?: string) {
        const { ownerId, presentation } = await this.access(projectId, conversationId)
        if (!presentation.historyAvailable || ownerId !== previousOwner) throw new ForbiddenException()
    }

    private async access(projectId: string, conversationId?: string) {
        const visitor = RequestContext.currentApiPrincipal()
        const decision = getRequestAuthorization(RequestContext.currentRequest())
        const tenantId = RequestContext.currentTenantId()
        const organizationId = RequestContext.getOrganizationId()
        if (
            !visitor ||
            !isPublicVisitorSession(visitor) ||
            visitor.clientSecretBindingType !== SecretTokenBindingType.PUBLIC_WORKBENCH ||
            visitor.resourceScope?.kind !== 'assistant' ||
            visitor.grantSource?.kind !== 'project' ||
            visitor.grantSource.projectId !== projectId ||
            decision?.subject !== visitor ||
            decision.action !== AssistantOperations.ReadProjectHistory ||
            decision.grant.role !== 'visitor' ||
            decision.grant.resourceId !== visitor.resourceScope.xpertId ||
            decision.params.projectId !== projectId ||
            decision.params.conversationId !== conversationId ||
            !tenantId ||
            !organizationId ||
            visitor.tenantId !== tenantId ||
            visitor.requestedOrganizationId !== organizationId ||
            !(await this.feature.isEnabled({ tenantId, organizationId }))
        )
            throw new ForbiddenException()

        const assistantId = visitor.resourceScope.xpertId
        const assistant = await this.assistants.getAccessiblePublishedXpert(assistantId)
        const { project } = await this.projects.assertAllowed(projectId, assistantId)
        if (
            assistant.id !== assistantId ||
            assistant.type !== XpertTypeEnum.Agent ||
            assistant.tenantId !== tenantId ||
            assistant.organizationId !== organizationId ||
            project.id !== projectId ||
            !project.ownerId ||
            !project.isPublic ||
            project.status !== 'active' ||
            project.tenantId !== tenantId ||
            project.organizationId !== organizationId
        )
            throw new ForbiddenException()
        return {
            scope: { tenantId, organizationId, assistantId, projectId },
            ownerId: project.ownerId,
            presentation: {
                projectName: redactSensitiveText(project.name),
                assistantName: redactSensitiveText(assistant.title || assistant.name),
                historyAvailable:
                    project.settings?.publicWorkbenchOnly === true &&
                    project.settings.publicConversationHistory === true
            }
        }
    }
}

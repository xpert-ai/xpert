// Legacy recovery requests share Bosi's persisted bootstrap and lock. Membership
// jobs only prepare workspaces; they never create a second personal Assistant.
import { AssistantBindingScope, AssistantCode, BosiRecoveryStatus } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { UserOrganizationService } from '@xpert-ai/server-core'
import { ForbiddenException, Injectable } from '@nestjs/common'
import { t } from 'i18next'
import { AssistantBindingService } from '../assistant-binding'
import { BosiBootstrapService } from '../assistant-binding/bosi/bosi-bootstrap.service'

@Injectable()
export class BosiRecoveryService {
    constructor(
        private readonly bindings: AssistantBindingService,
        private readonly bootstrap: BosiBootstrapService,
        private readonly memberships: UserOrganizationService
    ) {}

    private async requireCurrentMember() {
        const tenantId = RequestContext.currentTenantId()
        const organizationId = RequestContext.getOrganizationId()
        const userId = RequestContext.currentUserId()
        if (
            !tenantId ||
            !organizationId ||
            !userId ||
            !(await this.memberships.count({
                where: { tenantId, organizationId, userId, isActive: true }
            }))
        )
            throw new ForbiddenException(t('server-ai:Error.BosiRecoveryRequiresMember'))
    }

    async getStatus(): Promise<BosiRecoveryStatus> {
        await this.requireCurrentMember()
        const [binding, candidates] = await Promise.all([
            this.bindings.getBinding(AssistantCode.BOSI, AssistantBindingScope.USER),
            this.bindings.getAvailableXperts(AssistantBindingScope.USER, AssistantCode.BOSI)
        ])
        const base = {
            checkedAt: new Date().toISOString(),
            binding,
            candidates: candidates.map(({ id, name, title, workspaceId }) => ({ id, name, title, workspaceId })),
            canRecover: true
        }
        if (binding?.assistantId) {
            if (!candidates.some((candidate) => candidate.id === binding.assistantId))
                return { ...base, status: 'binding_inaccessible', code: 'binding_inaccessible', canRecover: false }
            if (!binding.desktopBootstrap) return { ...base, status: 'ready', code: 'ready' }
        }
        const setup = await this.bootstrap.setup()
        if (setup.assistantId) {
            if (setup.progress?.phase === 'welcome_failed')
                return { ...base, status: 'error', code: 'initialization_failed' }
            if (setup.progress && setup.progress.phase !== 'ready')
                return { ...base, status: 'initializing', code: 'initialization_running' }
            return { ...base, status: 'ready', code: 'ready' }
        }
        if (!setup.setup?.canInstall || !setup.setup.models.length)
            return { ...base, status: 'dependency_unavailable', code: 'model_required', canRecover: false }
        if (setup.progress) return { ...base, status: 'initializing', code: 'initialization_running' }
        return { ...base, status: 'missing', code: 'binding_missing' }
    }

    async recover(): Promise<BosiRecoveryStatus> {
        const status = await this.getStatus()
        if (status.status === 'ready' || !status.canRecover) return status
        const setup = await this.bootstrap.setup()
        const modelId = setup.progress?.modelId ?? setup.setup?.defaultModelId ?? setup.setup?.models[0]?.id
        if (!modelId) return { ...status, status: 'dependency_unavailable', code: 'model_required', canRecover: false }
        await this.bootstrap.create({ capabilities: setup.progress?.capabilities ?? [], modelId })
        await this.bootstrap.welcome()
        return this.getStatus()
    }
}

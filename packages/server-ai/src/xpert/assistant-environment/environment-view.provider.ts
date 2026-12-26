import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common'
import {
    AGENT_WORKBENCH_SLOT,
    AIPermissionsEnum,
    type XpertExtensionViewManifest,
    type XpertResolvedViewHostContext,
    type XpertViewActionRequest,
    type XpertViewQuery
} from '@xpert-ai/contracts'
import { ViewExtensionProvider, type IXpertViewExtensionProvider } from '@xpert-ai/plugin-sdk'
import { builtinRemoteEntry } from '../../view-extension/builtin-remote-entry'
import { builtinIcon } from '../../shared/icons/builtin-icons'
import { ASSISTANT_AUTHORING_FEATURE } from '../../view-extension/hosts/agent-view-features'
import { AssistantSettingsAccessPolicy } from '../assistant-settings/settings-access.policy'
import { AssistantEnvironmentViewService, environmentViewAction } from './environment-view.service'

export const ASSISTANT_ENVIRONMENT_PROVIDER = 'platform.assistant-environment'
const title = { en_US: 'Environment', zh_Hans: '运行环境' }
const icon = { type: 'svg' as const, value: builtinIcon('service') }

@ViewExtensionProvider(ASSISTANT_ENVIRONMENT_PROVIDER)
export class AssistantEnvironmentViewProvider implements IXpertViewExtensionProvider {
    constructor(
        private readonly access: AssistantSettingsAccessPolicy,
        private readonly environment: AssistantEnvironmentViewService
    ) {}

    supports(ctx: XpertResolvedViewHostContext) {
        return this.access.canAccess(ctx)
    }

    getViewManifests(ctx: XpertResolvedViewHostContext, slot: string): XpertExtensionViewManifest[] {
        if (!this.supports(ctx) || slot !== AGENT_WORKBENCH_SLOT) return []
        return [
            {
                key: 'environment',
                hostType: 'agent',
                slot,
                source: { provider: ASSISTANT_ENVIRONMENT_PROVIDER },
                title,
                icon,
                access: { publicVisitor: 'deny' },
                permissions: [AIPermissionsEnum.XPERT_EDIT],
                activation: { requiredFeatures: [ASSISTANT_AUTHORING_FEATURE] },
                workbench: { openMode: 'on-demand', menu: { enabled: true, order: 91, icon } },
                refreshable: true,
                view: {
                    type: 'remote_component',
                    runtime: 'react',
                    protocolVersion: 1,
                    component: { isolation: 'iframe', entry: 'assistant-environment' },
                    dataSource: { mode: 'platform' }
                },
                dataSource: {
                    mode: 'platform',
                    cache: { enabled: false },
                    querySchema: { supportsParameters: true }
                },
                actions: ['create', 'save', 'setDefault', 'delete'].map((key) => ({
                    key,
                    label: title,
                    actionType: 'invoke' as const
                }))
            }
        ]
    }

    getRemoteComponentEntry() {
        return builtinRemoteEntry(__dirname, 'assistant-environment', 'Assistant environment')
    }

    async getViewData(ctx: XpertResolvedViewHostContext, _key: string, query: XpertViewQuery) {
        if (!this.supports(ctx) || query.selectionId || query.search || query.cursor || query.page) {
            throw new ForbiddenException()
        }
        return { item: await this.environment.read(ctx) }
    }

    async executeViewAction(
        ctx: XpertResolvedViewHostContext,
        _key: string,
        key: string,
        request: XpertViewActionRequest
    ) {
        if (!this.supports(ctx) || !['create', 'save', 'setDefault', 'delete'].includes(key)) {
            throw new ForbiddenException()
        }
        try {
            const input = { ...(request.input ?? {}), op: key }
            const parsed = environmentViewAction.parse(input)
            return { success: true, data: await this.environment.act(ctx, parsed) }
        } catch (error) {
            if (error instanceof ForbiddenException) throw error
            if (error instanceof ConflictException) {
                return { success: false, failure: { kind: 'business' as const, code: error.message } }
            }
            if (error instanceof BadRequestException) {
                return { success: false, failure: { kind: 'business' as const, code: 'invalid' } }
            }
            throw error
        }
    }
}

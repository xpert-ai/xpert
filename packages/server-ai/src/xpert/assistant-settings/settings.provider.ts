import { BadRequestException, ConflictException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common'
import {
    AGENT_WORKBENCH_SLOT,
    AIPermissionsEnum,
    type XpertExtensionViewManifest,
    type XpertResolvedViewHostContext,
    type XpertViewActionRequest,
    type XpertViewQuery
} from '@xpert-ai/contracts'
import {
    ViewExtensionProvider,
    type IXpertViewExtensionProvider,
    type XpertViewFileActionFile
} from '@xpert-ai/plugin-sdk'
import { ZodError } from 'zod'
import { builtinRemoteEntry } from '../../view-extension/builtin-remote-entry'
import { builtinIcon } from '../../shared/icons/builtin-icons'
import { AssistantSettingsService } from './settings.service'
import { ASSISTANT_AUTHORING_FEATURE } from '../../view-extension/hosts/agent-view-features'
import { AssistantSettingsAccessPolicy } from './settings-access.policy'
import { SETTINGS_PROVIDER } from './settings.constants'

const title = { en_US: 'Assistant settings', zh_Hans: '专家设置' }
const icon = { type: 'svg' as const, value: builtinIcon('settings') }
const actions = [
    'editDsl',
    'save',
    'publish',
    'resume',
    'preferences',
    'connection',
    'tools',
    'templateSetupUpdate',
    'templateRoutineUpdate',
    'templateActivityRead',
    'templateSync',
    'templateUpgradeApply',
    'templateUpgradeResume',
    'templateUpgradeRollback'
]

@ViewExtensionProvider(SETTINGS_PROVIDER)
export class AssistantSettingsViewProvider implements IXpertViewExtensionProvider {
    constructor(
        private readonly settings: AssistantSettingsService,
        private readonly access: AssistantSettingsAccessPolicy
    ) {}
    supports(ctx: XpertResolvedViewHostContext) {
        return this.access.canAccess(ctx)
    }
    getViewManifests(ctx: XpertResolvedViewHostContext, slot: string): XpertExtensionViewManifest[] {
        if (slot !== AGENT_WORKBENCH_SLOT || !this.supports(ctx)) return []
        return [
            {
                key: 'settings',
                hostType: 'agent',
                slot,
                source: { provider: SETTINGS_PROVIDER },
                title,
                icon,
                access: { publicVisitor: 'deny' },
                permissions: [AIPermissionsEnum.XPERT_EDIT],
                activation: { requiredFeatures: [ASSISTANT_AUTHORING_FEATURE] },
                workbench: { openMode: 'on-demand', menu: { enabled: true, order: 90, icon } },
                view: {
                    type: 'remote_component',
                    runtime: 'react',
                    protocolVersion: 1,
                    component: { isolation: 'iframe', entry: 'assistant-settings' },
                    dataSource: { mode: 'platform' }
                },
                dataSource: {
                    mode: 'platform',
                    cache: { enabled: false },
                    querySchema: { supportsParameters: true, supportsSelection: true }
                },
                actions: [
                    ...actions.map((key) => ({ key, label: title, actionType: 'invoke' as const })),
                    { key: 'avatar', label: title, actionType: 'invoke', transport: 'file' }
                ],
                clientCommands: [
                    { key: 'workbench.content.status' },
                    { key: 'assistant_settings_published' },
                    { key: 'assistant_settings_open' },
                    { key: 'assistant_settings_target' }
                ]
            }
        ]
    }
    getRemoteComponentEntry() {
        return builtinRemoteEntry(__dirname, 'assistant-settings', 'Assistant settings')
    }
    async getViewData(ctx: XpertResolvedViewHostContext, _key: string, query: XpertViewQuery) {
        return { item: await this.settings.data(ctx, query) }
    }
    async executeViewAction(
        ctx: XpertResolvedViewHostContext,
        _key: string,
        key: string,
        request: XpertViewActionRequest
    ) {
        if (!actions.includes(key)) throw new ForbiddenException()
        try {
            return { success: true, data: await this.settings.action(ctx, key, request.input) }
        } catch (error) {
            if (error instanceof ForbiddenException) throw error
            const code =
                error instanceof ConflictException
                    ? 'conflict'
                    : error instanceof ServiceUnavailableException && key === 'publish'
                      ? 'check-publication'
                      : error instanceof ZodError || error instanceof BadRequestException
                        ? 'invalid'
                        : null
            if (!code) throw error
            return { success: false, failure: { kind: 'business' as const, code } }
        }
    }
    async executeViewFileAction(
        ctx: XpertResolvedViewHostContext,
        _key: string,
        key: string,
        _request: XpertViewActionRequest,
        file: XpertViewFileActionFile
    ) {
        if (key !== 'avatar') throw new ForbiddenException()
        return { success: true, data: await this.settings.avatar(ctx, file) }
    }
}

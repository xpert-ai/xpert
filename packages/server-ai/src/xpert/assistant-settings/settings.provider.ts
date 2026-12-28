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
import { z } from 'zod/v3'
import { AssistantSharingService } from '../sharing/sharing.service'
import { sharingSearchSchema, sharingSelectionSchema } from '../sharing/sharing.schema'
import { builtinRemoteEntry } from '../../view-extension/builtin-remote-entry'
import { builtinIcon } from '../../shared/icons/builtin-icons'
import { AssistantSettingsManagementService, managementRequest, managementStatus } from './management.service'
import { AssistantSettingsService } from './settings.service'
import { ASSISTANT_AUTHORING_FEATURE } from '../../view-extension/hosts/agent-view-features'
import { AssistantSettingsAccessPolicy } from './settings-access.policy'
import { SETTINGS_PROVIDER } from './settings.constants'
import { AssistantSettingsInvalidException } from './graph.service'

const title = { en_US: 'Assistant settings', zh_Hans: '专家设置' }
const icon = { type: 'svg' as const, value: builtinIcon('settings') }
const sharingQuery = z.discriminatedUnion('resource', [
    z.object({ resource: z.literal('sharing') }).strict(),
    sharingSearchSchema
        .extend({
            resource: z.literal('sharingCandidates'),
            groups: z.boolean(),
            skip: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
        })
        .strict()
])
const actions = [
    'hostAction',
    'saveSharing',
    'editDsl',
    'save',
    'publish',
    'resume',
    'setLatest',
    'deleteVersion',
    'preferences',
    'connection',
    'tools',
    'templateSetupUpdate',
    'templateRoutineUpdate',
    'templateSync',
    'templateUpgradeApply',
    'templateUpgradeResume',
    'templateUpgradeRollback',
    'commands'
]

function failureDetails(error: unknown) {
    if (error instanceof AssistantSettingsInvalidException) {
        return {
            ...(error.settingsPath?.length ? { path: error.settingsPath } : {}),
            ...(error.settingsReason ? { reason: error.settingsReason } : {})
        }
    }
    if (error instanceof ZodError) {
        const issue = error.issues[0]
        const path = issue?.path
        const avatarIndex = path?.findIndex((part) => part === 'avatar') ?? -1
        const avatarField = avatarIndex >= 0 ? path?.[avatarIndex + 1] : undefined
        const reason =
            avatarField === 'url'
                ? issue?.code === 'too_big'
                    ? 'avatarUrlTooLong'
                    : 'avatarUrlInvalid'
                : avatarField === 'background'
                  ? 'avatarBackgroundInvalid'
                  : avatarField === 'emoji'
                    ? 'avatarEmojiInvalid'
                    : avatarField === 'appearance'
                      ? 'avatarAppearanceInvalid'
                      : avatarIndex >= 0
                        ? 'avatarInvalid'
                        : 'invalidField'
        return path?.length ? { path, reason } : { reason }
    }
    if (error instanceof BadRequestException) {
        const response = error.getResponse()
        const message =
            typeof response === 'string'
                ? response
                : response && typeof response === 'object' && 'message' in response
                  ? response.message
                  : undefined
        return typeof message === 'string' && message.trim() ? { message } : {}
    }
    return {}
}

@ViewExtensionProvider(SETTINGS_PROVIDER)
export class AssistantSettingsViewProvider implements IXpertViewExtensionProvider {
    constructor(
        private readonly settings: AssistantSettingsService,
        private readonly access: AssistantSettingsAccessPolicy,
        private readonly sharing: AssistantSharingService,
        private readonly management: AssistantSettingsManagementService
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
                    { key: 'assistant_settings_close' },
                    { key: 'assistant_settings_target' },
                    { key: 'workbench.host.action' }
                ]
            }
        ]
    }
    getRemoteComponentEntry() {
        return builtinRemoteEntry(__dirname, 'assistant-settings', 'Assistant settings')
    }
    async getViewData(ctx: XpertResolvedViewHostContext, _key: string, query: XpertViewQuery) {
        const resource = query.parameters?.resource
        if (resource === 'management') {
            const parsed = managementStatus.safeParse(query.parameters)
            if (!parsed.success) throw new BadRequestException()
            return { item: await this.management.status(ctx, parsed.data.section) }
        }
        if (resource === 'sharing' || resource === 'sharingCandidates') {
            const parsed = sharingQuery.safeParse(query.parameters)
            if (!parsed.success) throw new BadRequestException()
            const params = parsed.data
            try {
                await this.access.loadAuthorizedAssistant(ctx, [])
                const item =
                    params.resource === 'sharing'
                        ? await this.sharing.get(ctx)
                        : await this.sharing.candidates(
                              ctx,
                              { search: params.search, skip: params.skip },
                              params.groups
                          )
                return { item }
            } catch (error) {
                if (error instanceof ForbiddenException) return { item: { success: false, code: 'forbidden' } }
                throw error
            }
        }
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
            if (key === 'hostAction') {
                const parsed = managementRequest.safeParse(request.input)
                if (!parsed.success || request.targetId !== undefined || Object.keys(request.parameters ?? {}).length)
                    throw new BadRequestException()
                const result = await this.management.execute(ctx, parsed.data)
                return { success: true, data: 'effect' in result ? result : { effect: 'result', value: result } }
            }
            if (key === 'saveSharing') {
                await this.access.loadAuthorizedAssistant(ctx, [])
                const parsed = sharingSelectionSchema.safeParse(request.input)
                if (!parsed.success || request.targetId !== undefined || Object.keys(request.parameters ?? {}).length)
                    throw new BadRequestException()
                const { add, remove, groups } = parsed.data
                await this.sharing.saveSelection(ctx, {
                    add,
                    remove,
                    groups: groups ? { groupIds: groups.groupIds, revision: groups.revision } : undefined
                })
                return { success: true, data: { saved: true } }
            }
            return { success: true, data: await this.settings.action(ctx, key, request.input) }
        } catch (error) {
            if (error instanceof ForbiddenException) {
                if (key === 'saveSharing' || key === 'hostAction')
                    return { success: false, failure: { kind: 'business' as const, code: 'forbidden' } }
                throw error
            }
            const code =
                error instanceof ConflictException
                    ? 'conflict'
                    : error instanceof ServiceUnavailableException && key === 'publish'
                      ? 'check-publication'
                      : error instanceof ZodError || error instanceof BadRequestException
                        ? 'invalid'
                        : null
            if (!code) throw error
            return { success: false, failure: { kind: 'business' as const, code, ...failureDetails(error) } }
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

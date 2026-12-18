import { ACTIVITY_CENTER_FEATURE } from '../../view-extension/hosts/agent-view-features'
import { activityEvidence } from './activity.evidence'
import { builtinRemoteEntry } from '../../view-extension/builtin-remote-entry'
import { BadRequestException, ForbiddenException } from '@nestjs/common'
import { t } from 'i18next'
import { z } from 'zod/v3'
import {
    AIPermissionsEnum,
    AGENT_WORKBENCH_SLOT,
    codingExecutionViewKey,
    WORKBENCH_NAVIGATION_OPEN_COMMAND,
    type XpertResolvedViewHostContext,
    type XpertExtensionViewManifest,
    type XpertViewQuery,
    type XpertViewActionRequest
} from '@xpert-ai/contracts'
import { ViewExtensionService } from '@xpert-ai/server-core'
import { ViewExtensionProvider, RequestContext, type IXpertViewExtensionProvider } from '@xpert-ai/plugin-sdk'
import { builtinIconDefinition } from '../../shared/icons/builtin-icons'
import { analyticsProvider, AssistantActivityService, isActivityActor } from './activity.service'
import { ActivityThreadActions, commandSchema } from './activity.thread'
import { activityQuery } from './activity.schema'

const provider = ACTIVITY_CENTER_FEATURE
const text = (en_US: string, zh_Hans: string) => ({ en_US, zh_Hans })
const invalid = () => new BadRequestException(t('server-ai:ActivityCenter.Invalid'))
const denied = () => new ForbiddenException(t('server-ai:ActivityCenter.Denied'))
const evidence = z
    .object({
        operation: z.literal('evidence'),
        mode: z.enum(['current', 'history']),
        after: z.coerce.number().int().min(0).max(20000).default(0)
    })
    .strict()
const analytics = z.object({ operation: z.literal('analytics') }).strict()
const control = z.object({ operation: z.literal('controls') }).strict()

@ViewExtensionProvider(provider)
export class ActivityViewProvider implements IXpertViewExtensionProvider {
    constructor(
        private readonly activity: AssistantActivityService,
        private readonly views: ViewExtensionService,
        private readonly threads: ActivityThreadActions
    ) {}
    supports(ctx: XpertResolvedViewHostContext) {
        return (
            ctx.hostType === 'agent' &&
            !!ctx.userId &&
            !!ctx.organizationId &&
            !!ctx.tenantId &&
            ctx.userId === RequestContext.currentUserId() &&
            ctx.organizationId === RequestContext.getOrganizationId() &&
            ctx.tenantId === RequestContext.currentTenantId() &&
            isActivityActor(ctx.hostId) &&
            RequestContext.hasPermission(AIPermissionsEnum.CHAT_VIEW)
        )
    }
    async getViewManifests(ctx: XpertResolvedViewHostContext, slot: string): Promise<XpertExtensionViewManifest[]> {
        if (
            slot !== AGENT_WORKBENCH_SLOT ||
            !this.supports(ctx) ||
            !(await this.activity.privateScope(ctx.runtimeScope?.conversationId))
        )
            return []
        const icon = builtinIconDefinition('activity')
        return [
            {
                key: 'runs',
                title: text('Activity center', '运行中心'),
                description: text(
                    'Find active runs, threads, services and execution history.',
                    '查看运行中的任务、对话分支、服务和执行历史'
                ),
                icon,
                hostType: 'agent',
                slot,
                activation: { requiredFeatures: [ACTIVITY_CENTER_FEATURE] },
                order: 10,
                refreshable: true,
                workbench: { openMode: 'on-demand', menu: { enabled: true, order: 10, icon } },
                source: { provider },
                view: {
                    type: 'remote_component',
                    runtime: 'react',
                    protocolVersion: 1,
                    component: { isolation: 'iframe', entry: 'activity-center' },
                    dataSource: { mode: 'platform' }
                },
                dataSource: {
                    mode: 'platform',
                    cache: { enabled: false },
                    querySchema: {
                        supportsParameters: true,
                        supportsPagination: true,
                        supportsSelection: true,
                        supportsSearch: true,
                        defaultPageSize: 30
                    }
                },
                clientCommands: [
                    { key: 'activity_center_link', label: text('Execution Analytics', '组织执行分析') },
                    { key: 'activity_center_read', label: text('Read my Bosi activity', '查看我的 Bosi 运行记录') },
                    { key: WORKBENCH_NAVIGATION_OPEN_COMMAND, label: text('Open in workbench', '在工作台打开') }
                ],
                actions: [
                    {
                        key: 'control',
                        label: text('Control selected run', '控制所选执行'),
                        actionType: 'invoke',
                        placement: 'toolbar'
                    }
                ]
            }
        ]
    }
    private async check(ctx: XpertResolvedViewHostContext, key: string) {
        if (
            key !== 'runs' ||
            !this.supports(ctx) ||
            !(await this.activity.privateScope(ctx.runtimeScope?.conversationId))
        )
            throw denied()
    }
    // Resolve the selection against the current actor and host on every detail or control request.
    private async resolve(
        ctx: XpertResolvedViewHostContext,
        selection: string | undefined,
        mode: 'current' | 'history'
    ) {
        if (!selection || selection.length > 200) throw invalid()
        const page = await this.activity.read(ctx.hostId, activityQuery.parse({ mode, selected: selection }), 'resolve')
        for (const item of page.items) {
            const node = [item, ...item.children].find((n) => n.key === selection)
            if (node) return { node, project: item.project?.id }
        }
        throw denied()
    }
    async getViewData(ctx: XpertResolvedViewHostContext, key: string, query: XpertViewQuery) {
        await this.check(ctx, key)
        const parameters = query.parameters ?? {}
        if (parameters.operation === 'analytics') {
            if (!analytics.safeParse(parameters).success || query.selectionId) throw invalid()
            const candidates = await this.activity.analyticsCandidates(ctx.hostId)
            if (!candidates) return { item: null }
            for (const candidate of candidates) {
                const views = await this.views.listSlotViews('agent', candidate.id, AGENT_WORKBENCH_SLOT)
                const target = views.find(
                    (v) =>
                        v.visible !== false &&
                        v.key === analyticsProvider + '__timeline' &&
                        v.source.provider === analyticsProvider &&
                        v.source.plugin === '@xpert-ai/plugin-execution-observability' &&
                        v.activation?.requiredFeatures?.includes('execution-observability')
                )
                if (target) return { item: { host: candidate.slug || candidate.id, viewKey: target.key } }
            }
            return { item: { setup: true } }
        }
        if (parameters.operation === 'evidence') {
            const request = evidence.safeParse(parameters)
            if (!request.success) throw invalid()
            const { node, project } = await this.resolve(ctx, query.selectionId, request.data.mode)
            if (!node.invocation || (!project && !node.assistant)) throw denied()
            const detail = await this.views.getViewData(
                project ? 'project' : 'agent',
                project || node.assistant!.id,
                codingExecutionViewKey,
                {
                    selectionId: node.invocation,
                    parameters: { after: request.data.after }
                }
            )
            const body = activityEvidence.parse(detail.item)
            if (body.execution.id !== node.invocation) throw denied()
            return { item: body }
        }
        if (parameters.operation === 'controls') {
            if (!control.safeParse(parameters).success) throw invalid()
            const { node } = await this.resolve(ctx, query.selectionId, 'current')
            if (!node.thread || !node.run || node.kind !== 'thread') throw denied()
            return { item: await this.threads.read(node.thread.id, node.run) }
        }
        const result = activityQuery.safeParse({
            ...parameters,
            search: query.search ?? '',
            page: query.page ?? 1,
            selected: query.selectionId
        })
        if (!result.success) throw invalid()
        return { item: await this.activity.read(ctx.hostId, result.data) }
    }
    async executeViewAction(
        ctx: XpertResolvedViewHostContext,
        key: string,
        action: string,
        request: XpertViewActionRequest
    ) {
        await this.check(ctx, key)
        const input = commandSchema.safeParse(request.input)
        if (action !== 'control' || !input.success) throw invalid()
        const { node } = await this.resolve(ctx, 'thread/' + input.data.thread, 'current')
        if (node.run !== input.data.run || node.thread?.id !== input.data.thread) throw denied()
        return this.threads.submit(input.data)
    }
    async getRemoteComponentEntry(ctx: XpertResolvedViewHostContext, key: string) {
        await this.check(ctx, key)
        return builtinRemoteEntry(__dirname, 'activity-center', 'Activity Center')
    }
}

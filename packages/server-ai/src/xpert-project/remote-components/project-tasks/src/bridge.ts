import { createSecureUuid } from '@xpert-ai/plugin-sdk/browser'
import { taskViewEntrySchema, restoreTaskView, type TaskViewState } from './view-state'
import { setViewVisible } from './view-visibility'
import { viewContextEventSchema } from '../../../../view-extension/remote-context'
import { z } from 'zod'
import {
    PROJECT_TASK_ICON_NAMES,
    projectTaskExecutionPurposeSchema,
    projectPipelineStageSchema
} from '@xpert-ai/contracts'
import { applyRemoteComponentTheme } from '@xpert-ai/shadcn-ui'

const capabilities = z.object({
    actions: z.array(z.object({ key: z.string() })).nullish(),
    clientCommands: z.array(z.object({ key: z.string() })).nullish()
})
let manifest: z.infer<typeof capabilities> | undefined

// Only the current host manifest may enable actions and navigation.
export function hasViewAction(key: string) {
    return !!manifest?.actions?.some((action) => action.key === key)
}
export function hasClientCommand(key: string) {
    return !!manifest?.clientCommands?.some((command) => command.key === key)
}

export function canOpenExecution() {
    return hasViewAction('execution-target') && hasClientCommand('workbench.navigation.open')
}

export function canOpenWorkspace() {
    return hasViewAction('workspace-target') && hasClientCommand('workbench.navigation.open')
}

const envelope = z
    .object({
        channel: z.literal('xpertai.remote_component'),
        type: z.string(),
        visible: z.boolean().optional(),
        scopeRevision: z.number().int().nonnegative().optional(),
        event: z.unknown().optional(),
        instanceId: z.string().nullish(),
        requestId: z.string().optional(),
        data: z.unknown().optional(),
        result: z.unknown().optional(),
        locale: z.string().optional(),
        viewState: z.unknown().optional(),
        manifest: capabilities.optional(),
        initialQuery: z
            .object({
                parameters: taskViewEntrySchema
                    .extend({
                        initialTab: z.string().optional(),
                        historyVisit: z.string().max(64).optional(),
                        configure: z.union([z.boolean(), z.string()]).optional()
                    })
                    .optional()
            })
            .optional(),
        message: z.string().optional(),
        code: z.string().optional(),
        theme: z
            .object({
                mode: z.string().optional(),
                density: z.enum(['default', 'compact']).optional(),
                tokens: z.record(z.union([z.string(), z.number()])).optional()
            })
            .optional()
    })
    .passthrough()
let instanceId: string | null = null
let scopeRevision: number | undefined
const pending = new Map<string, { resolve: (value: unknown) => void; reject: (reason: Error) => void; timer: number }>()
export function send(type: string, body: object = {}) {
    window.parent.postMessage(
        { channel: 'xpertai.remote_component', protocolVersion: 1, instanceId, scopeRevision, type, ...body },
        '*'
    )
}
export interface PipelineFocus extends TaskViewState {
    pipelineNodeId?: string
    pipelineReturn?: 'canvas' | 'detail'
}
let currentViewState: TaskViewState = {}
let historyVisit: string | undefined
let scheduledHistoryUpdate: number | undefined
function resetHistoryVisit(visit?: string) {
    if (scheduledHistoryUpdate !== undefined) cancelAnimationFrame(scheduledHistoryUpdate)
    scheduledHistoryUpdate = undefined
    historyVisit = visit
}
export const getTaskViewState = () => ({ ...currentViewState })
export function saveTaskViewState(patch: TaskViewState) {
    currentViewState = { ...currentViewState, ...patch }
    if (historyVisit && scheduledHistoryUpdate === undefined) {
        scheduledHistoryUpdate = requestAnimationFrame(() => {
            scheduledHistoryUpdate = undefined
            void request('invokeClientCommand', {
                commandKey: 'project.pipeline.history.update',
                payload: { visit: historyVisit, parameters: getTaskViewState() }
            }).catch(() => undefined)
        })
    }
    send('saveViewState', {
        state: Object.fromEntries(Object.entries(currentViewState).filter(([, value]) => value !== undefined))
    })
}
export function connect(
    onReady: (
        locale: string,
        entry: { pipeline: boolean; tab?: TaskViewState['initialTab']; configure: boolean; focus: PipelineFocus }
    ) => void,
    contextChanged: () => void
) {
    const listener = (event: MessageEvent<unknown>) => {
        if (event.source !== window.parent) return
        const parsed = envelope.safeParse(event.data)
        if (!parsed.success) return
        const message = parsed.data
        if (message.type === 'init' && message.instanceId) {
            manifest = message.manifest
            scopeRevision = message.scopeRevision
            applyRemoteComponentTheme(message.locale ?? 'en-US', message.theme)
            instanceId = message.instanceId
            setViewVisible(message.visible ?? true)
            const parameters = message.initialQuery?.parameters
            resetHistoryVisit(parameters?.historyVisit)
            currentViewState = restoreTaskView(message.viewState, parameters)
            onReady(message.locale ?? 'en-US', {
                pipeline: currentViewState.initialTab === 'pipeline',
                tab: currentViewState.initialTab,
                configure: message.initialQuery?.parameters?.configure === true,
                focus: {
                    ...currentViewState,
                    pipelineNodeId: parameters?.pipelineNodeId,
                    pipelineReturn: parameters?.pipelineReturn
                }
            })
            return
        }
        if (message.instanceId === instanceId && message.type === 'visibility' && message.visible !== undefined) {
            setViewVisible(message.visible)
            return
        }
        if (message.instanceId === instanceId && message.type === 'hostEvent') {
            const context = viewContextEventSchema.safeParse(message.event)
            if (context.success && context.data.data.revision > (scopeRevision ?? -1)) {
                scopeRevision = context.data.data.revision
                resetHistoryVisit()
                contextChanged()
            }
            return
        }
        if (!instanceId || message.instanceId !== instanceId || !message.requestId) return
        const request = pending.get(message.requestId)
        if (!request) return
        pending.delete(message.requestId)
        window.clearTimeout(request.timer)
        if (message.type === 'error') {
            request.reject(Object.assign(Error(message.message ?? 'Request failed'), { code: message.code }))
        } else request.resolve(message.data ?? message.result)
    }
    window.addEventListener('message', listener)
    send('ready')
    return () => {
        resetHistoryVisit()
        manifest = undefined
        setViewVisible(false)
        window.removeEventListener('message', listener)
        pending.forEach((item) => {
            window.clearTimeout(item.timer)
            item.reject(Error('View closed'))
        })
        pending.clear()
    }
}
export function request(type: string, body: object = {}): Promise<unknown> {
    if (
        type === 'executeAction' &&
        (!('actionKey' in body) || typeof body.actionKey !== 'string' || !hasViewAction(body.actionKey))
    )
        return Promise.reject(new Error('View action unavailable'))
    if (
        type === 'invokeClientCommand' &&
        (!('commandKey' in body) || typeof body.commandKey !== 'string' || !hasClientCommand(body.commandKey))
    )
        return Promise.reject(new Error('Client command unavailable'))
    const requestId = createSecureUuid()
    return new Promise((resolve, reject) => {
        const timer = window.setTimeout(() => {
            pending.delete(requestId)
            reject(Error('Request timed out'))
        }, 30000)
        pending.set(requestId, { resolve, reject, timer })
        send(type, { ...body, requestId })
    })
}
export const nodeSchema = z.object({
    controlKind: z.enum(['ordinary', 'provider', 'pipeline']).optional(),
    pipelineInstanceId: z.string().nullable().optional(),
    pipelineInstanceTitle: z.string().optional(),
    pipelineStages: z.array(projectPipelineStageSchema).optional(),
    pipelineApprovalTaskId: z.string().optional(),
    pipelineDisposition: z.enum(['active', 'removed', 'excluded', 'superseded']).nullable().optional(),
    executionCount: z.number().int().nonnegative().optional(),
    executionVersion: z.string().optional(),
    id: z.string(),
    title: z.string(),
    status: z.enum(['todo', 'in_progress', 'review', 'paused', 'done', 'blocked', 'cancelled']),
    progress: z.number().finite().min(0).max(100).nullish(),
    kind: z.enum(['task', 'summary', 'milestone']),
    taskType: z.string().nullish(),
    presentation: z
        .object({
            label: z.object({ en_US: z.string(), zh_Hans: z.string().optional() }),
            icon: z.enum(PROJECT_TASK_ICON_NAMES)
        })
        .nullish()
        .catch(null),
    executor: z.object({ provider: z.string(), toolId: z.string().optional() }).nullish(),
    parentTaskId: z.string().nullable(),
    predecessorIds: z.array(z.string()),
    providerKey: z.string().nullable(),
    sourceKey: z.string().nullable(),
    revision: z.number(),
    plannedStartAt: z.string().nullable(),
    plannedEndAt: z.string().nullable(),
    estimatedDurationMs: z.number().nullable(),
    actualStartAt: z.string().nullable(),
    actualEndAt: z.string().nullable(),
    diagnostic: z.string().nullable(),
    assigneeXpertId: z.string().nullable(),
    assigneeName: z.string().nullish(),
    assigneeAvatar: z
        .object({
            url: z.string().optional(),
            background: z.string().optional(),
            emoji: z.object({ id: z.string(), unified: z.string().optional() }).optional()
        })
        .nullish()
})
export const graphSchema = z.object({
    progressive: z.boolean().optional(),
    timelineBounds: z
        .object({ startAt: z.string().nullable(), endAt: z.string().nullable(), hasRunning: z.boolean() })
        .optional(),
    projectId: z.string(),
    projectTitle: z.string().optional(),
    canEditPlan: z.boolean().optional(),
    cursor: z.string(),
    tasks: z.array(nodeSchema),
    executions: z.array(
        z.object({
            id: z.string(),
            taskId: z.string(),
            xpertId: z.string().nullish(),
            executorName: z.string().nullish(),
            attempt: z.number(),
            purpose: projectTaskExecutionPurposeSchema.nullish(),
            purposeType: z.enum(['implementation', 'review']).optional(),
            isRework: z.boolean().optional(),
            businessResult: z.enum(['rejected']).optional(),
            reviewReportAvailable: z.boolean().optional(),
            status: z.string(),
            invocationId: z.string().nullish(),
            invocationStatus: z
                .enum(['queued', 'running', 'waiting', 'cancelling', 'succeeded', 'failed', 'cancelled', 'unknown'])
                .nullish(),
            runtimeProvider: z.string().optional(),
            runtimeToolId: z.string().optional(),
            runtimeServiceRef: z.string().optional(),
            timelineParent: z.object({ parentAttemptId: z.string(), registeredAt: z.string().nullish() }).optional(),
            pipelineAttemptKind: z.enum(['initial', 'technical_retry']).optional(),
            runtimeStatus: z.string().optional(),
            runtimeStartedAt: z.string().nullish(),
            runtimeCompletedAt: z.string().nullish(),
            agentExecutionId: z.string().nullish(),
            startedAt: z.string().nullish(),
            completedAt: z.string().nullish(),
            error: z.string().nullish(),
            outputSummary: z.string().nullish(),
            delegations: z
                .array(
                    z.object({
                        id: z.string(),
                        taskId: z.string(),
                        taskTitle: z.string(),
                        attempt: z.number(),
                        status: z.string(),
                        invocationId: z.string(),
                        createdAt: z.string().nullish(),
                        invocationStatus: z
                            .enum([
                                'queued',
                                'running',
                                'waiting',
                                'cancelling',
                                'succeeded',
                                'failed',
                                'cancelled',
                                'unknown'
                            ])
                            .nullish(),
                        runtimeProvider: z.string().optional(),
                        runtimeToolId: z.string().optional(),
                        runtimeStartedAt: z.string().nullish(),
                        runtimeCompletedAt: z.string().nullish(),
                        error: z.string().nullish()
                    })
                )
                .optional()
        })
    ),
    diagnostics: z.array(z.object({ providerKey: z.string(), message: z.string() }))
})
export type Graph = z.infer<typeof graphSchema>
export type Node = z.infer<typeof nodeSchema>

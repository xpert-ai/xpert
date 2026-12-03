import { createSecureUuid } from '@xpert-ai/plugin-sdk/browser'
import { viewContextEventSchema } from '../../../../view-extension/remote-context'
import { z } from 'zod'
import { installShadcnThemeVars } from '@xpert-ai/shadcn-ui'

const envelope = z.object({
    channel: z.literal('xpertai.remote_component'),
    type: z.string(),
    scopeRevision: z.number().int().nonnegative().optional(),
    event: z.unknown().optional(),
    instanceId: z.string().nullish(),
    requestId: z.string().optional(),
    data: z.unknown().optional(),
    result: z.unknown().optional(),
    message: z.string().optional(),
    locale: z.string().optional(),
    manifest: z.object({ key: z.string() }).optional(),
    initialQuery: z
        .object({
            selectionId: z.string().optional(),
            parameters: z.object({ title: z.string().optional() }).optional()
        })
        .optional(),
    theme: z
        .object({
            mode: z.string().optional(),
            density: z.enum(['default', 'compact']).optional(),
            tokens: z.record(z.union([z.string(), z.number()])).optional()
        })
        .optional(),
    debug: z.object({ enabled: z.boolean().optional() }).optional()
})
let instanceId: string | null = null
let scopeRevision: number | undefined
const pending = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: number }>()
function send(type: string, body: object = {}) {
    window.parent.postMessage(
        { channel: 'xpertai.remote_component', protocolVersion: 1, instanceId, scopeRevision, type, ...body },
        '*'
    )
}
export function connect(
    init: (selectionId: string | null, locale: string, create: boolean, title: string) => void,
    contextChanged: () => void
) {
    const receive = (event: MessageEvent<unknown>) => {
        if (event.source !== window.parent) return
        const parsed = envelope.safeParse(event.data)
        if (!parsed.success) return
        const message = parsed.data
        if (message.type === 'init' && message.instanceId) {
            scopeRevision = message.scopeRevision
            instanceId = message.instanceId
            for (const [key, value] of Object.entries(message.theme?.tokens ?? {}))
                document.documentElement.style.setProperty(
                    `--xui-${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`,
                    String(value)
                )
            installShadcnThemeVars({ density: message.theme?.density ?? 'compact' })
            document.documentElement.classList.toggle('dark', message.theme?.mode === 'dark')
            document.documentElement.lang = message.locale ?? 'en-US'
            if (message.debug?.enabled)
                console.debug('[scheduler-detail] initialized', { selectionId: message.initialQuery?.selectionId })
            init(
                message.initialQuery?.selectionId ?? null,
                message.locale ?? 'en-US',
                message.manifest?.key === 'platform.scheduler__create',
                message.initialQuery?.parameters?.title ?? ''
            )
            return
        }
        if (message.instanceId === instanceId && message.type === 'hostEvent') {
            const context = viewContextEventSchema.safeParse(message.event)
            if (context.success && context.data.data.revision > (scopeRevision ?? -1)) {
                scopeRevision = context.data.data.revision
                contextChanged()
            }
            return
        }
        if (!instanceId || message.instanceId !== instanceId || !message.requestId) return
        const call = pending.get(message.requestId)
        if (!call) return
        pending.delete(message.requestId)
        window.clearTimeout(call.timer)
        if (message.type === 'error') call.reject(Error(message.message ?? 'Request failed'))
        else call.resolve(message.data ?? message.result)
    }
    window.addEventListener('message', receive)
    send('ready')
    return () => {
        window.removeEventListener('message', receive)
        pending.forEach((call) => {
            window.clearTimeout(call.timer)
            call.reject(Error('View closed'))
        })
        pending.clear()
    }
}
export function request(type: string, body: object): Promise<unknown> {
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

export const scheduleSchema = z.object({
    frequency: z.enum(['Once', 'Daily', 'Weekly', 'Monthly', 'Yearly']),
    time: z.string(),
    dayOfWeek: z.number().optional(),
    dayOfMonth: z.number().optional(),
    month: z.number().optional(),
    date: z.string().optional()
})
export const destinationSchema = z.discriminatedUnion('type', [
    z.object({ type: z.literal('new_chat') }),
    z.object({
        type: z.literal('conversation'),
        conversationId: z.string().uuid(),
        threadId: z.string().uuid(),
        title: z.string()
    })
])
export type Destination = z.infer<typeof destinationSchema>
export function destinationInput(value: Destination | undefined) {
    if (value?.type === 'conversation')
        return { type: value.type, conversationId: value.conversationId, threadId: value.threadId }
    return value
}

const firstRunSchema = z.object({ date: z.string().date(), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/) })
export type FirstRun = z.infer<typeof firstRunSchema>

export const detailSchema = z.object({
    item: z
        .object({
            id: z.string(),
            name: z.string(),
            prompt: z.string(),
            monitor: z.boolean().optional(),
            destination: destinationSchema.optional(),
            intervalMinutes: z.number().int().optional(),
            firstRun: firstRunSchema.optional(),
            nextRunAt: z.string().nullish(),
            options: scheduleSchema.nullish(),
            timeZone: z.string().nullish(),
            status: z.enum(['scheduled', 'paused', 'archived']),
            statusReason: z.string().nullish(),
            scheduleDescription: z.string().optional(),
            runs: z.array(
                z.object({
                    id: z.string(),
                    title: z.string().nullish(),
                    status: z.string().nullish(),
                    createdAt: z.string().optional()
                })
            ),
            total: z.number(),
            page: z.number(),
            pageSize: z.number()
        })
        .nullable()
})
export type Detail = NonNullable<z.infer<typeof detailSchema>['item']>
export type Schedule = z.infer<typeof scheduleSchema>
export const actionSchema = z.object({
    success: z.boolean(),
    message: z.string().optional(),
    data: z.unknown().optional()
})

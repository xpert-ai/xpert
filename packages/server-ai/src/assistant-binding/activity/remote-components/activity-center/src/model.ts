import { z } from 'zod'
import { scopedRequest } from '@xpert-ai/plugin-sdk/remote-component'
import {
    executionObservationRecordSchema,
    WORKBENCH_NAVIGATION_OPEN_COMMAND,
    type WorkbenchNavigationOpenPayload
} from '@xpert-ai/contracts'

const label = z.object({ id: z.string(), slug: z.string(), name: z.string() })
const portrait = z.object({
    url: z
        .string()
        .regex(/^(?:https?:\/\/|data:image\/(?:png|jpe?g|gif|webp|avif);base64,|\/(?!\/))/i)
        .nullish()
        .catch(undefined),
    background: z.string().nullish(),
    emoji: z.object({ unified: z.string().optional(), id: z.string().optional() }).nullish()
})
const node = z.object({
    key: z.string(),
    kind: z.enum(['thread', 'pipeline', 'task', 'node', 'invocation', 'service']),
    title: z.string().nullish(),
    status: z.string(),
    provider: z.string().nullish(),
    started: z.string().nullish(),
    updated: z.string(),
    finished: z.string().nullish(),
    progress: z.string().nullish(),
    slow: z.boolean().optional(),
    diagnostics: z.boolean().optional(),
    attempt: z.number().nullish(),
    parent: z.string().optional(),
    assistant: label.optional(),
    executor: label.optional(),
    invocation: z.string().optional(),
    thread: z.object({ id: z.string(), conversation: z.string().nullish(), assistant: label }).optional(),
    observation: executionObservationRecordSchema
        .pick({ id: true, status: true, activity: true, assessment: true })
        .optional(),
    run: z.string().nullish(),
    instance: z.string().nullish(),
    attention: z.string().nullish()
})
const work = node.extend({
    primary: node,
    children: z.array(node),
    steps: z.array(node),
    needsAttention: z.boolean(),
    category: z.string(),
    latest: z.string().nullish(),
    project: z.object({ id: z.string(), name: z.string() }).optional()
})
export const snapshot = z.object({
    item: z.object({
        host: label,
        avatars: z.record(z.string(), portrait).optional().catch(undefined),
        global: z.boolean(),
        canReadProjects: z.boolean(),
        active: z.number(),
        total: z.number(),
        unknown: z.number(),
        attention: z.number(),
        incomplete: z.array(z.string()),
        limited: z.array(z.string()).optional(),
        scanLimit: z.number().positive().optional(),
        items: z.array(work),
        pageSize: z.number(),
        observedAt: z.string()
    })
})
export type ActivityNode = z.output<typeof node>
export type Portrait = z.output<typeof portrait>
export type ActivityWork = z.output<typeof work>
export type Snapshot = z.output<typeof snapshot>['item']
export const filters = [
    'all',
    'attention',
    'running',
    'waiting',
    'unknown',
    'thread',
    'pipeline',
    'task',
    'invocation',
    'service'
] as const
export const scopes = ['mine', 'projects'] as const
export const roles = ['all', 'owner', 'executor'] as const
export const groups = ['assistant', 'project', 'runtime'] as const
export const initial = z.object({
    compact: z.boolean().catch(false),
    filter: z.enum(filters).catch('all'),
    scope: z.preprocess((value) => (value === 'organization' ? 'projects' : value), z.enum(scopes).catch('mine')),
    role: z.enum(roles).catch('all'),
    group: z.enum(groups).catch('assistant'),
    q: z.string().max(160).catch(''),
    history: z.boolean().catch(false)
})
export type Options = z.output<typeof initial>
// A hosted Bosi session has a single-Assistant catalog. Let the signed-in Cloud host
// read the same personal View as the drawer. All actions stay on the original View.
export async function readActivity(send: ReturnType<typeof scopedRequest>, query: object, personal: boolean) {
    if (personal) {
        const reply = z
            .object({ success: z.boolean(), code: z.string().optional(), data: z.unknown() })
            .parse(await send('invokeClientCommand', { commandKey: 'activity_center_read', payload: query }))
        if (reply.success) return { value: reply.data, personal: true }
        if (reply.code !== 'unsupported' && reply.code !== 'unsupported_command') throw Error()
    }
    return { value: await send('requestData', { query }), personal: false }
}

export async function navigate(payload: WorkbenchNavigationOpenPayload) {
    const result = z
        .object({ success: z.boolean() })
        .parse(await scopedRequest()('invokeClientCommand', { commandKey: WORKBENCH_NAVIGATION_OPEN_COMMAND, payload }))
    if (!result.success) throw Error()
}
// Reuse formatters across rows and snapshots.
const clockOptions: Intl.DateTimeFormatOptions = {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
}
const clock = new Intl.DateTimeFormat(undefined, clockOptions)
const calendar = new Intl.DateTimeFormat(undefined, { ...clockOptions, month: '2-digit', day: '2-digit' })
export function time(value?: string | null, day = false) {
    const stamp = value ? Date.parse(value) : NaN
    return Number.isFinite(stamp) ? (day ? calendar : clock).format(stamp) : '—'
}

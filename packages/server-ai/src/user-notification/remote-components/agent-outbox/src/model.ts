import { request } from '@xpert-ai/plugin-sdk/remote-component'
import { z } from 'zod/v3'
import { directoryEntry, ruleSchema, uuid, type OutboxAction } from '../../../agent-outbox/rules.schema'
export const home = z.object({
    admin: z.boolean(),
    channels: z.array(
        z.object({
            channel: z.string(),
            available: z.boolean(),
            label: z.object({ en_US: z.string(), zh_Hans: z.string().optional() })
        })
    )
})
export type Channels = z.infer<typeof home>['channels']
export const entry = z.object({
    id: uuid,
    key: z.string(),
    version: z.number(),
    published: z.number().nullable(),
    state: z.string(),
    rule: ruleSchema,
    active: ruleSchema.nullable(),
    editedAt: z.string(),
    editor: z.string().optional(),
    lastUsed: z.string().optional(),
    pending: z.number().optional(),
    choices: z.array(directoryEntry).optional()
})
export type Entry = z.infer<typeof entry>
export const log = z.object({
    id: uuid,
    name: z.string(),
    test: z.boolean(),
    version: z.number(),
    recipients: z.number(),
    success: z.number(),
    total: z.number(),
    status: z.string(),
    createdAt: z.string()
})
export const receipt = log.pick({ id: true, name: true, version: true, createdAt: true, test: true }).extend({
    executionId: z.string().nullish(),
    actorId: z.string().optional(),
    actorName: z.string().optional(),
    attempts: z.array(
        z.object({
            id: uuid.nullish(),
            channel: z.string().nullish(),
            userId: uuid.optional(),
            userName: z.string().optional(),
            state: z.string().nullable(),
            reason: z.string().nullish(),
            attemptedAt: z.string().nullish(),
            attemptId: uuid.nullish(),
            availableAt: z.string().nullish(),
            readAt: z.string().nullish(),
            retry: z.boolean().optional()
        })
    )
})
export const revision = z.object({
    version: z.number(),
    actorId: uuid,
    operation: z.string(),
    createdAt: z.string(),
    snapshot: ruleSchema.nullable()
})
export const preview = z.object({
    recipients: z.number(),
    projectName: z.string().optional(),
    projectRecipients: z.number().optional(),
    fixedRecipients: z.number().optional(),
    overlap: z.number().default(0),
    pending: z.number(),
    notice: z.string(),
    previous: ruleSchema.nullable()
})
export const projects = z.object({ items: z.array(z.object({ id: uuid, name: z.string() })) })
export async function data<T extends z.ZodTypeAny>(
    schema: T,
    section: string,
    params: object = {}
): Promise<z.output<T>> {
    const parameters = Object.fromEntries(
        Object.entries({ section, ...params }).filter(([, value]) => value !== undefined)
    )
    const raw = await request('requestData', { query: { parameters } })
    return schema.parse(raw)
}
export class OutboxVersionConflict extends Error {}
export async function act(key: OutboxAction, input: object) {
    const raw = await request('executeAction', { actionKey: key, input })
    const response = z
        .object({
            success: z.boolean(),
            data: z.unknown(),
            failure: z.object({ kind: z.literal('business'), code: z.string() }).optional()
        })
        .parse(raw)
    if (!response.success) {
        if (response.failure?.code === 'outbox_version_conflict') throw new OutboxVersionConflict()
        throw Error('failed')
    }
    return response.data
}

import { createContext, useContext } from 'react'
import { request } from '@xpert-ai/plugin-sdk/remote-component'
import { z } from 'zod/v3'
import { directoryEntry, ruleSchema, uuid, type OutboxAction } from '../../../agent-outbox/rules.schema'

export const Locale = createContext('en-US')
export function useCopy() {
    const locale = useContext(Locale)
    const zh = locale.startsWith('zh')
    return {
        t: (cn: string, en: string) => (zh ? cn : en),
        date: (s: string) =>
            new Date(s).toLocaleString(zh ? 'zh-CN' : 'en-US', {
                month: 'short',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit'
            }),
        channel: (channels: Channels, key: string) => {
            if (key === 'in_app') return zh ? '站内通知' : 'In-app'
            const item = channels.find((c) => c.channel === key)
            return (zh ? item?.label.zh_Hans : item?.label.en_US) ?? key
        },
        status: (key: string) => states[key]?.[zh ? 0 : 1] ?? key
    }
}
const states: Record<string, [string, string]> = {
    changes: ['有未发布修改', 'Unpublished changes'],
    draft: ['草稿', 'Draft'],
    active: ['已启用', 'Active'],
    disabled: ['未启用', 'Inactive'],
    archived: ['已归档', 'Archived'],
    pending: ['待投递', 'Pending'],
    success: ['全部成功', 'Successful'],
    failed: ['失败', 'Failed'],
    unknown: ['待核对', 'Unconfirmed'],
    partial: ['部分成功', 'Partial'],
    cancelled: ['未投递', 'Not sent'],
    accepted: ['渠道已接收', 'Accepted'],
    delivered: ['站内已送达', 'Delivered'],
    blocked: ['已阻止', 'Blocked'],
    save: ['保存草稿', 'Draft saved'],
    publish: ['发布', 'Published'],
    disable: ['停用', 'Disabled'],
    archive: ['归档', 'Archived'],
    retry: ['重试', 'Retry']
}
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
    overlap: z.number().default(0),
    pending: z.number(),
    notice: z.string(),
    previous: ruleSchema.nullable()
})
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

import { z } from 'zod'
import { AiModelTypeEnum, XpertWorkbenchInitialLayoutEnum } from '@xpert-ai/contracts'
import { assistantAppearanceInputSchema } from '../assistant-appearance/assistant-appearance.schema'

const key = z.string().trim().min(1).max(256)
const text = z.string().max(32000)
const title = z.string().trim().min(1).max(256)
const safeKey = key.refine((k) => !['__proto__', 'constructor', 'prototype'].includes(k))
const scalar = z.union([z.string().max(32000), z.number().finite(), z.boolean(), z.null()])
export type Json = string | number | boolean | null | Json[] | { [k: string]: Json }
const json: z.ZodType<Json> = z.lazy(() => z.union([scalar, z.array(json).max(512), z.record(safeKey, json)]))
export const fields = z.record(safeKey, json).refine((o) => JSON.stringify(o).length <= 128000)
const model = z
    .object({
        copilotId: key.optional(),
        model: key.optional(),
        modelType: z.nativeEnum(AiModelTypeEnum).optional(),
        referencedId: key.optional(),
        options: fields.optional()
    })
    .strict()
    .refine((m) => !!m.referencedId || !!(m.copilotId && m.model))
const forType = (type: AiModelTypeEnum) => model.refine((m) => m.modelType === undefined || m.modelType === type)
const llm = forType(AiModelTypeEnum.LLM)
const primary = z
    .object({ primary: llm, allowed: z.array(llm).max(100) })
    .strict()
    .refine(({ primary, allowed }) => {
        const ids = [primary, ...allowed].map((m) => m.referencedId || JSON.stringify([m.copilotId, m.model]))
        return new Set(ids).size === ids.length
    })
const question = z.object({ label: z.string().max(256), prompt: text.refine((value) => !!value.trim()) }).strict()
const enabled = z.boolean()
export const revision = z.string().regex(/^[a-f0-9]{64}$/)
const capabilities = z
    .object({
        capabilities: z
            .array(z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/))
            .max(32)
            .refine((keys) => new Set(keys).size === keys.length),
        realtimeVoice: z.object({ modelId: key, voice: key }).strict().optional(),
        sandboxProvider: z.string().max(200).nullable().optional()
    })
    .strict()
const summary = z
    .object({
        enabled,
        maxMessages: z.number().int().min(4).max(200),
        retainMessages: z.number().int().min(0).max(200),
        prompt: text
    })
    .strict()
    .refine((s) => !s.enabled || s.maxMessages - s.retainMessages >= 4)

export const sections = z
    .object({
        general: z
            .object({
                title: z.string().max(256),
                description: text,
                avatar: assistantAppearanceInputSchema.shape.avatar.nullable(),
                tags: z.array(z.object({ id: z.string().uuid(), name: z.string().max(256) }).strict()).max(128)
            })
            .strict(),
        models: primary,
        conversation: z
            .object({
                opener: z.object({ enabled, message: text, questions: z.array(question).max(10) }).strict(),
                frequentQuestions: enabled,
                suggestion: z.object({ enabled, prompt: text }).strict(),
                title: z.object({ enabled, instruction: text }).strict()
            })
            .strict(),
        workbench: z
            .object({
                initialLayout: z.nativeEnum(XpertWorkbenchInitialLayoutEnum),
                defaultViewKey: key.nullable(),
                messagePresentation: z.enum(['transcript', 'bubbles']).nullable()
            })
            .strict(),
        files: z
            .object({
                enabled,
                maxNum: z.number().int().min(1).max(10),
                fileTypes: z.array(z.enum(['document', 'image', 'audio', 'video', 'others'])).max(5)
            })
            .strict(),
        speech: z
            .object({
                ttsEnabled: enabled,
                ttsModel: forType(AiModelTypeEnum.TTS).nullable(),
                sttEnabled: enabled,
                sttModel: forType(AiModelTypeEnum.SPEECH2TEXT).nullable()
            })
            .strict()
            .refine((s) => (!s.ttsEnabled || !!s.ttsModel) && (!s.sttEnabled || !!s.sttModel)),
        memory: z.object({ summary, enabled }).strict(),
        runtime: z.object({ recursionLimit: z.number().int().min(10).max(10000) }).strict(),
        capabilities
    })
    .strict()
export const graphChange = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('attach'), expertId: key, parentKey: key }).strict(),
    z.object({ kind: z.literal('detach'), key }).strict(),
    z
        .object({
            kind: z.literal('subagent'),
            key: key.optional(),
            value: z
                .object({
                    title,
                    description: text,
                    prompt: text,
                    parentKey: key,
                    disableMessageHistory: enabled,
                    required: enabled,
                    copilotModel: llm.nullable()
                })
                .strict()
        })
        .strict(),
    z
        .object({
            kind: z.literal('middleware'),
            key: key.optional(),
            agentKey: key,
            provider: key,
            title,
            required: enabled,
            options: fields,
            tools: z.record(safeKey, z.boolean())
        })
        .strict(),
    z.object({ kind: z.literal('remove'), key, agentKey: key }).strict(),
    z.object({ kind: z.literal('order'), agentKey: key, order: z.array(key).max(256) }).strict(),
    z.object({ kind: z.literal('trigger'), provider: key, title, enabled, config: fields }).strict(),
    z.object({ kind: z.literal('remove-trigger'), provider: key }).strict()
])
export const save = z
    .object({ revision, changes: sections.partial(), graph: graphChange.optional() })
    .strict()
    .refine((s) => !!s.graph || Object.keys(s.changes).length > 0)
export const preferences = z.object({ bindingId: key, soul: text.nullable(), profile: text.nullable() }).strict()
export const connection = z.discriminatedUnion('operation', [
    z.object({ operation: z.literal('begin'), provider: key }).strict(),
    z.object({ operation: z.literal('poll'), provider: key, session: key }).strict(),
    z.object({ operation: z.literal('cancel'), provider: key, session: key }).strict(),
    z.object({ operation: z.literal('complete'), provider: key, session: key }).strict(),
    z.object({ operation: z.literal('disconnect'), provider: key }).strict()
])
export const toolsInput = z.object({ provider: key, options: fields }).strict()
export type Edits = z.output<typeof sections>
export type GraphChange = z.output<typeof graphChange>

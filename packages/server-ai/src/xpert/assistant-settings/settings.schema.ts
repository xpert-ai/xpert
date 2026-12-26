import { llmRoleSchema } from '../../copilot/llm-defaults'
import { policy } from '../assistant-creation/policy'
import { z } from 'zod'
import { portId, workflowConfig } from './orchestration/workflow.schema'
import { XpertParameterTypeEnum, AiModelTypeEnum, XpertWorkbenchInitialLayoutEnum } from '@xpert-ai/contracts'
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
    .object({ primary: llm.nullable(), defaultModelRole: llmRoleSchema.optional(), allowed: z.array(llm).max(100) })
    .strict()
    .refine(({ primary, allowed, defaultModelRole }) => {
        if (!!primary === !!defaultModelRole) return false
        const ids = (primary ? [primary, ...allowed] : allowed).map(
            (m) => m.referencedId || JSON.stringify([m.copilotId, m.model])
        )
        return new Set(ids).size === ids.length
    })
const question = z.union([
    z.object({ label: z.string().max(256), prompt: text.refine((value) => !!value.trim()) }).strict(),
    z
        .object({
            label: z.string().max(256),
            url: z
                .string()
                .trim()
                .min(1)
                .max(2048)
                .refine((value) =>
                    /^(?:https?:\/\/|localhost(?::\d+)?(?:[/?#]|$)|127(?:\.\d+){3}(?::\d+)?(?:[/?#]|$)|\[::1\](?::\d+)?(?:[/?#]|$))/i.test(
                        value
                    )
                ),
            prompt: text.optional()
        })
        .strict(),
    z.object({ label: z.string().max(256), viewKey: key }).strict()
])
const enabled = z.boolean()
export const revision = z.string().regex(/^[a-f0-9]{64}$/)
const capabilities = z
    .object({
        creation: policy.optional(),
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
const coordinate = z.number().finite().min(-1000000).max(1000000)
const position = z.object({ x: coordinate, y: coordinate }).strict()
const original = z.number().int().nonnegative().optional()
const template = z.object({ original, role: z.enum(['human', 'ai']), text }).strict()
const parameter = z
    .object({
        original,
        name: safeKey,
        type: z.nativeEnum(XpertParameterTypeEnum),
        description: text.nullable(),
        optional: enabled,
        options: z.array(z.string().max(256)).max(256).optional()
    })
    .strict()
const advanced = z
    .object({
        sensitive: enabled,
        end: enabled,
        mute: enabled,
        retry: z.object({ enabled, stopAfterAttempt: z.number().int().min(1).max(10) }).strict(),
        fallback: z
            .object({ enabled, copilotModel: llm.nullable() })
            .strict()
            .refine((v) => !v.enabled || !!v.copilotModel),
        attachment: z.object({ enabled, resolution: z.enum(['high', 'low']), variable: key }).strict(),
        parameters: z.array(parameter).max(256),
        promptTemplates: z.array(template).max(128)
    })
    .strict()
    .partial()
export type AdvancedPatch = z.output<typeof advanced>
const agentFields = z
    .object({
        title,
        description: text,
        prompt: text,
        disableMessageHistory: enabled,
        defaultModelRole: llmRoleSchema.optional(),
        copilotModel: llm.nullable()
    })
    .strict()
const stepFields = { title, config: workflowConfig }
const routeFields = { from: key, to: key, port: portId.optional() }
const operation = z.discriminatedUnion('type', [
    z
        .object({ type: z.literal('createWorkflow'), key: z.string().regex(/^new_[0-9]+$/), position, ...stepFields })
        .strict(),
    z.object({ type: z.literal('updateWorkflow'), key, ...stepFields }).strict(),
    z.object({ type: z.literal('removeWorkflow'), key }).strict(),
    z.object({ type: z.literal('connectWorkflow'), ...routeFields }).strict(),
    z.object({ type: z.literal('reconnectWorkflow'), key, ...routeFields }).strict(),
    z.object({ type: z.literal('disconnectWorkflow'), key }).strict(),
    z.object({ type: z.literal('moveWorkflow'), key, position }).strict(),
    z
        .object({
            type: z.literal('create'),
            key: z.string().regex(/^new_[0-9]+$/),
            position,
            value: agentFields.extend(advanced.shape)
        })
        .strict(),
    z.object({ type: z.literal('move'), key, position }).strict(),
    z.object({ type: z.literal('update'), key, value: agentFields.extend(advanced.shape).partial() }).strict(),
    z.object({ type: z.literal('remove'), key }).strict(),
    z.object({ type: z.literal('disconnect'), key }).strict(),
    z.object({ type: z.literal('reconnect'), key, from: key, to: key, required: enabled.optional() }).strict(),
    z.object({ type: z.literal('setRequired'), key, required: enabled }).strict(),
    z
        .object({
            type: z.literal('connect'),
            from: key,
            to: key,
            connectionType: z.enum(['agent', 'edge']),
            required: enabled.optional()
        })
        .strict()
])
export type Operation = z.output<typeof operation>
export const graphChange = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('orchestration'), operations: z.array(operation).min(1).max(1000) }).strict(),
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
                    defaultModelRole: llmRoleSchema.optional(),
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

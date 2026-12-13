import { z } from 'zod'
import type { WorkflowNodeTypeEnum } from '@xpert-ai/contracts'

// Shared by the settings adapter and the server. Unknown subtypes and richer nested
// structures remain Studio-owned. Never round-trip a raw workflow entity through a view.
const text = z.string().max(32000)
const nonempty = text.refine((s) => s.trim().length > 0)
export const portId = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/)
const safe = (s: string) => !s.split('.').some((p) => ['__proto__', 'constructor', 'prototype'].includes(p))
export const selector = z
    .string()
    .regex(/^[\p{L}_$][\p{L}\d_$-]*(?:\.[\p{L}\d_$-]+)*$/u)
    .max(256)
    .refine(safe)
const name = z
    .string()
    .regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/)
    .refine(safe)
export const operator = z.enum([
    'contains',
    'not-contains',
    'equal',
    'not-equal',
    'gt',
    'lt',
    'ge',
    'le',
    'starts-with',
    'ends-with',
    'empty',
    'not-empty',
    'is-true',
    'is-false'
])
const condition = z
    .object({
        id: portId,
        variableSelector: selector,
        varType: z.string().max(64).optional(),
        comparisonOperator: operator,
        value: text.optional()
    })
    .strict()
    .refine((c) => unary(c.comparisonOperator) || !!c.value?.trim())
export function unary(op: string) {
    return ['empty', 'not-empty', 'is-true', 'is-false'].includes(op)
}
const unique = (ids: string[]) => new Set(ids).size === ids.length
const branch = z
    .object({
        caseId: portId.refine((id) => !['else', 'fail', 'edge'].includes(id)),
        logicalOperator: z.enum(['and', 'or']),
        conditions: z
            .array(condition)
            .min(1)
            .max(32)
            .refine((rows) => unique(rows.map((r) => r.id)))
    })
    .strict()
const input = z
    .object({ name, variable: selector, type: z.string().max(64).optional(), optional: z.boolean().optional() })
    .strict()
const assign = z
    .object({
        id: portId,
        variableSelector: selector,
        operation: z.literal('overwrite'),
        inputType: z.enum(['variable', 'constant']),
        value: nonempty
    })
    .strict()
    .refine((v) => (v.inputType === 'variable' ? selector.safeParse(v.value).success : safe(v.value)))
const result = z.discriminatedUnion('type', [
    z.object({ type: z.literal('last_message') }).strict(),
    z.object({ type: z.literal('variable'), variableSelector: selector }).strict(),
    z.object({ type: z.literal('template'), template: nonempty }).strict()
])
const param = z
    .object({
        name,
        type: z.enum(['string', 'number', 'boolean']),
        optional: z.boolean().optional(),
        description: text.optional()
    })
    .strict()
export const workflowConfig = z.discriminatedUnion('type', [
    z
        .object({
            type: z.literal('agent-workflow'),
            toolName: z
                .string()
                .regex(/^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/)
                .refine(safe),
            toolDescription: text.optional(),
            toolParameters: z
                .array(param)
                .max(64)
                .refine((p) => unique(p.map((i) => i.name)))
                .optional(),
            isEnd: z.boolean().optional(),
            returnSource: result.optional()
        })
        .strict(),
    z
        .object({
            type: z.literal('if-else'),
            cases: z
                .array(branch)
                .min(1)
                .max(32)
                .refine((rows) => unique(rows.map((r) => r.caseId)))
        })
        .strict(),
    z.object({ type: z.literal('answer'), promptTemplate: nonempty, mute: z.boolean().optional() }).strict(),
    z
        .object({
            type: z.literal('template'),
            code: nonempty,
            inputParams: z
                .array(input)
                .max(64)
                .refine((rows) => unique(rows.map((r) => r.name)))
                .optional()
        })
        .strict(),
    z
        .object({
            type: z.literal('assigner'),
            assigners: z
                .array(assign)
                .min(1)
                .max(64)
                .refine((rows) => unique(rows.map((r) => r.id)))
        })
        .strict(),
    z.object({ type: z.literal('end') }).strict()
])
export type WorkflowConfig = z.output<typeof workflowConfig>
export type StepKind = WorkflowConfig['type'] & `${WorkflowNodeTypeEnum}`
export type Step = { key: string; group: string; readonly: boolean; config?: WorkflowConfig; kind?: string }
export function outputs(config?: WorkflowConfig): (string | undefined)[] {
    if (!config) return [undefined, 'fail']
    if (config.type === 'end') return []
    if (config.type === 'if-else') return [...config.cases.map((c) => c.caseId), 'else']
    return [undefined]
}
export function routeType(a?: Step, b?: Step, port?: string) {
    if (!a || !b || a.key === b.key || a.readonly || b.readonly || a.group || b.group) return
    if ((a.kind && !a.config) || (b.kind && !b.config)) return
    if (!a.config && !b.config && !port) return
    if (!outputs(a.config).includes(port)) return
    if (b.config?.type === 'agent-workflow') return !a.config && !port ? 'workflow' : undefined
    return 'edge'
}

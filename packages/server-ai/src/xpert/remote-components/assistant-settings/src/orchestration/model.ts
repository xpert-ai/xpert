import { llmRole } from '../../../../../shared/remote-components/model-role'
import { z } from 'zod'
import { workflowConfig } from '../../../../assistant-settings/orchestration/workflow.schema'
import { avatar, model } from '../model'

const point = z.object({ x: z.number().finite(), y: z.number().finite() })
export const refs = z.object({
    tools: z.number(),
    knowledge: z.number(),
    middleware: z.number(),
    skills: z.number(),
    workflow: z.number(),
    experts: z.number(),
    other: z.number()
})
const agent = z.object({
    key: z.string(),
    title: z.string(),
    description: z.string(),
    prompt: z.string(),
    avatar: avatar.nullish().catch(undefined),
    position: point,
    group: z.string(),
    primary: z.boolean(),
    readonly: z.boolean(),
    protected: z.boolean(),
    refs,
    retry: z.object({ enabled: z.boolean(), stopAfterAttempt: z.number() }),
    fallback: z.object({ enabled: z.boolean(), copilotModel: model.nullable() }),
    attachment: z.object({ enabled: z.boolean(), resolution: z.enum(['high', 'low']), variable: z.string() }),
    parameters: z.array(
        z.object({
            original: z.number().optional(),
            name: z.string(),
            type: z.string(),
            description: z.string().nullable(),
            optional: z.boolean(),
            options: z.array(z.string()).optional()
        })
    ),
    promptTemplates: z.array(
        z.object({ original: z.number().optional(), role: z.enum(['human', 'ai']), text: z.string() })
    ),
    defaultModelRole: llmRole.optional(),
    copilotModel: model.nullable(),
    disableMessageHistory: z.boolean(),
    sensitive: z.boolean(),
    end: z.boolean(),
    mute: z.boolean()
})
const link = z.object({
    key: z.string(),
    from: z.string(),
    to: z.string(),
    type: z.enum(['agent', 'edge']),
    required: z.boolean().nullish(),
    readonly: z.boolean()
})
const workflow = z.object({
    key: z.string(),
    title: z.string(),
    kind: z.string(),
    config: workflowConfig.optional(),
    protected: z.boolean().default(false),
    position: point,
    group: z.string(),
    readonly: z.boolean()
})
const route = z.object({
    key: z.string(),
    from: z.string(),
    to: z.string(),
    type: z.enum(['edge', 'workflow']),
    port: z.string().optional(),
    readonly: z.boolean()
})
export type Workflow = z.output<typeof workflow>
export type Route = z.output<typeof route>
export const graph = z.object({
    nodes: z.array(agent),
    connections: z.array(link),
    revision: z.string(),
    variables: z.array(z.object({ path: z.string(), type: z.string(), writable: z.boolean() })).default([]),
    workflows: z.array(workflow).default([]),
    routes: z.array(route).default([])
})
export type Agent = z.output<typeof agent>
export type Link = z.output<typeof link>
export type Graph = z.output<typeof graph>
export type Point = z.output<typeof point>
// Scale presentation only. Existing graph positions always stay in Studio coordinates.
export function canvasGeometry(rem: number) {
    return {
        nodeWidth: 16.5 * rem,
        rowHeight: 7 * rem,
        rowGap: 6.25 * rem,
        columnGap: 5 * rem
    }
}
export type CanvasGeometry = ReturnType<typeof canvasGeometry>

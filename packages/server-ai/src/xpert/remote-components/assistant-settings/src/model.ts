import { llmRole } from '../../../../shared/remote-components/model-role'
import { z } from 'zod'
import { request } from '@xpert-ai/plugin-sdk/remote-component'

export const navigation = [
    {
        label: 'navBasics',
        sections: ['general', 'models', 'conversation', 'workbench', 'template', 'files', 'speech', 'memory']
    },
    {
        label: 'navAgent',
        sections: [
            'capabilities',
            'externalExperts',
            'subagents',
            'orchestration',
            'skills',
            'commands',
            'middleware',
            'assistant'
        ]
    },
    { label: 'navPublish', sections: ['sharing', 'web', 'api', 'publication'] },
    { label: 'navAccount', sections: ['personalization', 'statistics', 'advanced'] }
] as const
export const pages = navigation.map((group) => group.sections).flat()
export type Section = (typeof pages)[number]
export const sectionOf = (key: unknown) => pages.find((p) => p === key)
export const label = z
    .union([z.string(), z.object({ en_US: z.string().optional(), zh_Hans: z.string().optional() })])
    .nullish()
const text = z
    .string()
    .nullish()
    .transform((v) => v ?? '')
export const model = z.object({
    copilotId: z.string().optional(),
    model: z.string().optional(),
    referencedId: z.string().optional(),
    modelType: z.string().optional(),
    options: z.record(z.unknown()).nullish()
})
export type Model = z.infer<typeof model>
const tag = z.object({ id: z.string(), name: text })
export const tags = z.array(tag)
export const avatar = z
    .object({
        url: z.string().nullish(),
        background: z.string().nullish(),
        emoji: z.object({ id: z.string(), unified: z.string().optional() }).passthrough().nullish()
    })
    .passthrough()
const enabled = z.boolean()
const values = z.object({
    general: z.object({ title: text, description: text, tags, avatar: avatar.nullable() }),
    models: z.object({ defaultModelRole: llmRole.optional(), primary: model.nullable(), allowed: z.array(model) }),
    conversation: z.object({
        opener: z.object({ enabled, message: text, questions: z.array(z.object({ label: text, prompt: text })) }),
        frequentQuestions: enabled,
        suggestion: z.object({ enabled, prompt: text }),
        title: z.object({ enabled, instruction: text })
    }),
    workbench: z.object({
        initialLayout: z.string(),
        defaultViewKey: z.string().nullable(),
        messagePresentation: z.string().nullable()
    }),
    files: z.object({ enabled, maxNum: z.number(), fileTypes: z.array(z.string()) }),
    speech: z.object({
        ttsEnabled: enabled,
        ttsModel: model.nullable(),
        sttEnabled: enabled,
        sttModel: model.nullable()
    }),
    memory: z.object({
        enabled,
        summary: z.object({ enabled, maxMessages: z.number(), retainMessages: z.number(), prompt: text })
    }),
    runtime: z.object({ recursionLimit: z.number() })
})
export const snapshot = z.object({
    id: z.string(),
    name: text,
    workspaceDataScope: text,
    revision: z.string(),
    hasDraft: enabled,
    pending: enabled,
    bound: enabled,
    canConnect: enabled,
    archived: enabled,
    values
})
export type Snapshot = z.output<typeof snapshot>
export type Values = Snapshot['values']
export type Selection = {
    creation?: { mode: 'simple' | 'advanced'; autonomous: boolean; personalPublish: boolean }
    capabilities: string[]
    sandboxProvider: string
    realtimeVoice?: { modelId: string; voice: string }
}
export type Changes = Partial<Values> & { capabilities?: Selection }
export type Patch = <K extends keyof Values>(key: K, value: Values[K]) => void
export const response = z.object({
    success: z.boolean(),
    failure: z.object({ code: z.string() }).optional(),
    data: z.unknown()
})
// One target per isolated renderer. A new selection remounts Settings and invalidates the old request scope.
let target: string | undefined

/** Route a renderer's reads and writes to the selected assistant. Pass undefined to restore the host view. */
export function bindTarget(id?: string) {
    target = id
}

/** Validate the resource response against the same schema for local and cross-assistant views. */
export async function load<S extends z.ZodTypeAny>(
    resource: string,
    schema: S,
    params: object = {}
): Promise<z.output<S>> {
    const raw = target
        ? await request('invokeClientCommand', {
              commandKey: 'assistant_settings_target',
              payload: { id: target, resource, parameters: params }
          })
        : await request('requestData', { query: { parameters: { resource, ...params } } })
    return schema.parse(z.object({ item: z.unknown() }).parse(raw).item)
}

/** Send edits through the active target and preserve failure codes for conflict handling. */
export async function action(key: string, input: object) {
    const result = response.parse(
        target
            ? await request('invokeClientCommand', {
                  commandKey: 'assistant_settings_target',
                  payload: { id: target, action: key, input }
              })
            : await request('executeAction', { actionKey: key, input })
    )
    if (!result.success) throw Error(result.failure?.code ?? 'failed')
    return result.data
}
export function identity(m?: Model | null) {
    return m?.referencedId ?? (m?.copilotId && m.model ? m.copilotId + '/' + m.model : '')
}
export function validate(changes: Changes): Section | undefined {
    const { models, conversation, memory, files, runtime, speech } = changes
    if (models) {
        if (!!models.primary === !!models.defaultModelRole) return 'models'
        const ids = (models.primary ? [models.primary, ...models.allowed] : models.allowed).map(identity)
        if (ids.some((id) => !id) || new Set(ids).size !== ids.length) return 'models'
    }
    if (conversation?.opener.questions.some((q) => !q.prompt.trim())) return 'conversation'
    const s = memory?.summary
    if (
        s?.enabled &&
        (s.maxMessages - s.retainMessages < 4 ||
            s.retainMessages < 0 ||
            s.maxMessages > 200 ||
            !Number.isInteger(s.maxMessages) ||
            !Number.isInteger(s.retainMessages))
    )
        return 'memory'
    if (files && (!Number.isInteger(files.maxNum) || files.maxNum < 1 || files.maxNum > 10)) return 'files'
    if (
        runtime &&
        (!Number.isInteger(runtime.recursionLimit) || runtime.recursionLimit < 10 || runtime.recursionLimit > 10000)
    )
        return 'capabilities'
    if (
        speech &&
        ((speech.ttsEnabled && !identity(speech.ttsModel)) || (speech.sttEnabled && !identity(speech.sttModel)))
    )
        return 'speech'
    if (changes.capabilities?.capabilities.includes('realtime-voice') && !changes.capabilities.realtimeVoice?.voice)
        return 'speech'
}
export function move<T>(items: T[], from: number, to: number) {
    const next = [...items]
    next.splice(to, 0, ...next.splice(from, 1))
    return next
}

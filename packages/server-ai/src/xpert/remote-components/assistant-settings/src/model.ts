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
const workbenchViewIcon = z
    .object({
        type: z.enum(['image', 'svg', 'emoji']),
        value: z.string().trim().min(1),
        color: z.string().nullish()
    })
    .nullish()
    .catch(undefined)
export const avatar = z
    .object({
        url: z.string().nullish(),
        background: z.string().nullish(),
        emoji: z.object({ id: z.string(), unified: z.string().optional() }).passthrough().nullish()
    })
    .passthrough()
const enabled = z.boolean()
const openerQuestion = z.union([
    z.object({ label: text, prompt: text }).strict(),
    z.object({ label: text, url: text, prompt: text.optional() }).strict(),
    z.object({ label: text, viewKey: text }).strict()
])
export const workbenchViews = z.array(z.object({ key: z.string(), title: label, icon: workbenchViewIcon }))
const values = z.object({
    general: z.object({ title: text, description: text, tags, avatar: avatar.nullable() }),
    models: z.object({ defaultModelRole: llmRole.optional(), primary: model.nullable(), allowed: z.array(model) }),
    conversation: z.object({
        opener: z.object({ enabled, message: text, questions: z.array(openerQuestion) }),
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
    failure: z
        .object({
            code: z.string(),
            message: z.string().optional(),
            path: z.array(z.union([z.string(), z.number()])).optional(),
            reason: z.string().optional()
        })
        .optional(),
    // Business failures may omit a result payload. Keep the failure metadata
    // available to the renderer instead of rejecting the whole response.
    data: z.unknown().optional()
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
    if (!result.success) {
        const error = new SettingsActionError(
            result.failure?.code ?? 'failed',
            result.failure?.message,
            result.failure?.reason
        )
        error.path = result.failure?.path
        throw error
    }
    return result.data
}

export class SettingsActionError extends Error {
    readonly code: string
    path?: Array<string | number>
    reason?: string

    constructor(code: string, message?: string, reason?: string) {
        super(message || code)
        this.name = 'SettingsActionError'
        this.code = code
        this.reason = reason
    }
}

export function identity(m?: Model | null) {
    return m?.referencedId ?? (m?.copilotId && m.model ? m.copilotId + '/' + m.model : '')
}

export type SettingsValidationIssue = {
    section: Section
    reason:
        | 'titleTooLong'
        | 'descriptionTooLong'
        | 'tooManyTags'
        | 'primaryRequired'
        | 'primaryAndRole'
        | 'modelRequired'
        | 'modelType'
        | 'duplicateModels'
        | 'openerPromptRequired'
        | 'openerUrlInvalid'
        | 'tooManyStarters'
        | 'summaryRange'
        | 'fileRange'
        | 'fileTypes'
        | 'runtimeRange'
        | 'speechModelRequired'
        | 'speechModelType'
        | 'realtimeVoiceRequired'
}

export function validationIssue(changes: Changes): SettingsValidationIssue | undefined {
    const { general, models, conversation, memory, files, runtime, speech } = changes
    if (general) {
        if (general.title.length > 256) return { section: 'general', reason: 'titleTooLong' }
        if (general.description.length > 32000) return { section: 'general', reason: 'descriptionTooLong' }
        if (general.tags.length > 128) return { section: 'general', reason: 'tooManyTags' }
    }
    if (models) {
        if (!!models.primary === !!models.defaultModelRole)
            return { section: 'models', reason: models.primary ? 'primaryAndRole' : 'primaryRequired' }
        const ids = (models.primary ? [models.primary, ...models.allowed] : models.allowed).map(identity)
        if (ids.some((id) => !id)) return { section: 'models', reason: 'modelRequired' }
        if (models.primary?.modelType && models.primary.modelType !== 'llm')
            return { section: 'models', reason: 'modelType' }
        if (models.allowed.some((model) => model.modelType && model.modelType !== 'llm'))
            return { section: 'models', reason: 'modelType' }
        if (new Set(ids).size !== ids.length) return { section: 'models', reason: 'duplicateModels' }
    }
    if (conversation) {
        if (conversation.opener.questions.length > 10) return { section: 'conversation', reason: 'tooManyStarters' }
        for (const question of conversation.opener.questions) {
            if ('url' in question) {
                if (!question.url.trim()) return { section: 'conversation', reason: 'openerPromptRequired' }
                if (
                    !/^(?:https?:\/\/|localhost(?::\d+)?(?:[/?#]|$)|127(?:\.\d+){3}(?::\d+)?(?:[/?#]|$)|\[::1\](?::\d+)?(?:[/?#]|$))/i.test(
                        question.url.trim()
                    )
                )
                    return { section: 'conversation', reason: 'openerUrlInvalid' }
            } else if ('viewKey' in question) {
                if (!question.viewKey.trim()) return { section: 'conversation', reason: 'openerPromptRequired' }
            } else if (!question.prompt.trim()) return { section: 'conversation', reason: 'openerPromptRequired' }
        }
    }
    const s = memory?.summary
    if (
        s &&
        (!Number.isInteger(s.maxMessages) ||
            !Number.isInteger(s.retainMessages) ||
            s.maxMessages < 4 ||
            s.maxMessages > 200 ||
            s.retainMessages < 0 ||
            s.retainMessages > 200 ||
            (s.enabled && s.maxMessages - s.retainMessages < 4))
    )
        return { section: 'memory', reason: 'summaryRange' }
    if (files && (!Number.isInteger(files.maxNum) || files.maxNum < 1 || files.maxNum > 10))
        return { section: 'files', reason: 'fileRange' }
    if (files && files.fileTypes.length > 5) return { section: 'files', reason: 'fileTypes' }
    if (
        runtime &&
        (!Number.isInteger(runtime.recursionLimit) || runtime.recursionLimit < 10 || runtime.recursionLimit > 10000)
    )
        return { section: 'capabilities', reason: 'runtimeRange' }
    if (
        speech &&
        ((speech.ttsEnabled && !identity(speech.ttsModel)) || (speech.sttEnabled && !identity(speech.sttModel)))
    )
        return { section: 'speech', reason: 'speechModelRequired' }
    if (
        speech &&
        ((speech.ttsModel?.modelType && speech.ttsModel.modelType !== 'tts') ||
            (speech.sttModel?.modelType && speech.sttModel.modelType !== 'speech2text'))
    )
        return { section: 'speech', reason: 'speechModelType' }
    if (
        changes.capabilities?.capabilities.includes('realtime-voice') &&
        (!changes.capabilities.realtimeVoice?.modelId || !changes.capabilities.realtimeVoice.voice)
    )
        return { section: 'speech', reason: 'realtimeVoiceRequired' }
}

export function validate(changes: Changes): Section | undefined {
    return validationIssue(changes)?.section
}
export function move<T>(items: T[], from: number, to: number) {
    const next = [...items]
    next.splice(to, 0, ...next.splice(from, 1))
    return next
}

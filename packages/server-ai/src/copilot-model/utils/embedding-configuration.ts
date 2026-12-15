import { ForbiddenException } from '@nestjs/common'
import type { TCopilotModel } from '@xpert-ai/contracts'
import { t } from 'i18next'
import { createHash } from 'crypto'

export type TEmbeddingFingerprintInput = {
    provider?: string | null
    model?: string | null
    dimensions?: number | null
    options?: unknown
    providerConfig?: unknown
}

function normalizeForFingerprint(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map((item) => normalizeForFingerprint(item))
    }

    if (value && typeof value === 'object') {
        const entries = Object.entries(value)
            .filter(([, entryValue]) => entryValue !== undefined)
            .sort(([left], [right]) => left.localeCompare(right))

        return Object.fromEntries(entries.map(([key, entryValue]) => [key, normalizeForFingerprint(entryValue)]))
    }

    return value
}

export function configuredEmbeddingFingerprint(model: Partial<TCopilotModel>, dimensions: number) {
    const provider = model.copilot?.modelProvider
    return createEmbeddingFingerprint({
        provider: provider?.providerName ?? provider?.providerType ?? null,
        model: model.model || model.copilot?.copilotModel?.model || null,
        dimensions,
        options: model.options ?? null,
        providerConfig: {
            providerId: provider?.id ?? null,
            providerName: provider?.providerName ?? null,
            providerType: provider?.providerType ?? null,
            options: provider?.options ?? null
        }
    })
}

export function createEmbeddingFingerprint(input: TEmbeddingFingerprintInput) {
    const payload = normalizeForFingerprint({
        provider: input.provider ?? null,
        model: input.model ?? null,
        dimensions: input.dimensions ?? null,
        options: input.options ?? null,
        providerConfig: input.providerConfig ?? null
    })

    return createHash('sha256').update(JSON.stringify(payload)).digest('hex')
}

export function invalidEmbeddingIndex() {
    return new ForbiddenException(
        t('server-ai:Error.KnowledgebaseEmbeddingIndexInvalid', {
            defaultValue: 'The embedding index is incomplete or does not match its model. Rebuild the index.'
        })
    )
}

export function assertEmbeddingConfiguration(
    model: Partial<TCopilotModel> & { id?: string },
    index: { dimensions: number; fingerprint: string; modelId: string }
) {
    const { dimensions, fingerprint, modelId } = index
    const configured = model.options?.dimensions ?? model.options?.dimension
    if (model.id !== modelId || (configured != null && configured !== dimensions)) throw invalidEmbeddingIndex()
    if (configuredEmbeddingFingerprint(model, dimensions) === fingerprint) return
    // Legacy explicit-dimension indexes may omit the provider's context window. No vector option is ignored.
    const options = { ...model.options }
    delete options.context_size
    if (
        configuredEmbeddingFingerprint(
            { ...model, options: Object.keys(options).length ? options : undefined },
            dimensions
        ) !== fingerprint
    )
        throw invalidEmbeddingIndex()
}

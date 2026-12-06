import { t } from 'i18next'

const reasons = ['credentials', 'rate_limit', 'unavailable'] as const
type Reason = (typeof reasons)[number]
const prefix = 'FILE_EMBEDDING_PROVIDER:'

/** Only call at the model invocation boundary. Provider text and vendor codes are not a contract. */
export function embeddingProviderReason(error: unknown): Reason {
    const status = providerHttpStatus(error)
    if (status === 401 || status === 403) return 'credentials'
    if (status === 429) return 'rate_limit'
    return 'unavailable'
}

function providerHttpStatus(error: unknown): number | undefined {
    if (!error || typeof error !== 'object') return undefined
    // ModelProviderHttpError and OpenAI-compatible clients expose status directly.
    if ('status' in error && typeof error.status === 'number') return error.status
    // Axios exposes the HTTP status on its response, including across package copies.
    if ('response' in error && error.response && typeof error.response === 'object') {
        const response = error.response
        if ('status' in response && typeof response.status === 'number') return response.status
    }
    return undefined
}

export function embeddingProviderMessage(reason: Reason) {
    return `${prefix}${reason}: ${t(`server-ai:Error.file_embedding_provider_${reason}`)}`
}

export function publicEmbeddingProviderError(message: string): string | null {
    // This is our persisted discriminator, not free-text provider error classification.
    if (!message.startsWith(prefix)) return null
    const reason = reasons.find((value) => message.startsWith(`${prefix}${value}:`))
    return reason ? t(`server-ai:Error.file_embedding_provider_${reason}`) : null
}

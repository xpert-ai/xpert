import {
    embeddingProviderMessage,
    embeddingProviderReason,
    publicEmbeddingProviderError
} from './embedding-provider-error'

jest.mock('i18next', () => ({ t: (key: string) => key }))

describe('Embedding provider failure classification', () => {
    it.each([
        [401, 'credentials'],
        [403, 'credentials'],
        [429, 'rate_limit'],
        [400, 'unavailable'],
        [402, 'unavailable'],
        [500, 'unavailable']
    ])('classifies HTTP %s independently of response text', (status, expected) => {
        const error = Object.assign(new Error('overdue unauthorized 429 secret private endpoint'), { status })
        const reason = embeddingProviderReason(error)
        expect(reason).toEqual(expected)
        const result = embeddingProviderMessage(reason)
        expect(result).not.toContain('secret')
        expect(result).not.toContain('private endpoint')
        expect(publicEmbeddingProviderError(result)).toContain(`file_embedding_provider_${expected}`)
    })
    it('accepts structured errors from another package copy and Axios responses', () => {
        expect(embeddingProviderReason({ status: 401 })).toBe('credentials')
        expect(embeddingProviderReason({ response: { status: 429 } })).toBe('rate_limit')
    })
    it.each([
        new Error('403 overdue balance token=secret'),
        new Error('permission denied for table file_embedding'),
        new Error('401 invalid API key'),
        new Error('429 Too many requests'),
        { code: 'insufficient_quota' },
        { status: '401' },
        { response: { status: '429' } },
        { status: 429.5 },
        null,
        'unauthorized'
    ])('does not infer a reason from free text or unrecognized fields: %p', (error) => {
        expect(embeddingProviderReason(error)).toBe('unavailable')
    })
    it('does not stringify unknown provider objects', () => {
        expect(
            embeddingProviderReason({
                toString: () => {
                    throw new Error('not a parser')
                }
            })
        ).toBe('unavailable')
    })
    it('does not publish arbitrary provider messages', () => {
        expect(publicEmbeddingProviderError('raw credentials')).toBeNull()
        expect(publicEmbeddingProviderError('FILE_EMBEDDING_PROVIDER:injected: secret')).toBeNull()
    })
})

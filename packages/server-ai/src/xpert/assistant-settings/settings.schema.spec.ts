import { save } from './settings.schema'

const revision = 'a'.repeat(64)
const conversation = {
    opener: { enabled: true, message: '', questions: [] },
    frequentQuestions: false,
    suggestion: { enabled: false, prompt: '' },
    title: { enabled: false, instruction: '' }
}

describe('assistant settings opener actions', () => {
    it('accepts prompt, URL and Workbench view starters', () => {
        const result = save.parse({
            revision,
            changes: {
                conversation: {
                    ...conversation,
                    opener: {
                        ...conversation.opener,
                        questions: [
                            { label: 'Ask', prompt: 'Prepare a report' },
                            { label: 'Docs', url: 'https://example.com/docs', prompt: 'Optional context' },
                            { label: 'Review', viewKey: 'reviews__list' }
                        ]
                    }
                }
            }
        })
        expect(result.changes.conversation?.opener.questions).toHaveLength(3)
    })

    it('rejects URL starters with unsupported protocols', () => {
        expect(() =>
            save.parse({
                revision,
                changes: {
                    conversation: {
                        ...conversation,
                        opener: {
                            ...conversation.opener,
                            questions: [{ label: 'Unsafe', url: 'javascript:alert(1)' }]
                        }
                    }
                }
            })
        ).toThrow()
    })
})

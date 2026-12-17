import { PROJECT_CONTEXT, projectContext, projectContextPrompt } from './project-context'

const scope = { mode: 'project-required', onMissing: 'confirm' } as const
const pending = { id: 'session', options: { projectCreation: { status: 'awaiting_confirmation' as const } } }
const project = { id: 'a', applicationKey: 'plugin:app', projectTypeKey: 'book', name: 'First book' }

describe('project facts exposed to the model', () => {
    it('distinguishes pending confirmation from an ordinary unbound conversation', () => {
        expect(
            projectContextPrompt({ conversationId: 'session', [PROJECT_CONTEXT]: projectContext(pending, scope) })
        ).toContain('"status":"awaiting_confirmation"')
        expect(
            projectContextPrompt({ conversationId: 'other', [PROJECT_CONTEXT]: projectContext(pending, scope) })
        ).toContain('"status":"unbound"')
    })

    it('only exposes verified metadata in the same project and conversation', () => {
        const options = {
            conversationId: 'session',
            projectId: 'a',
            [PROJECT_CONTEXT]: projectContext({ ...pending, projectId: 'a' }, scope, project)
        }
        const text = projectContextPrompt(options)
        expect(text).toContain('"status":"active"')
        expect(text).toContain('"projectName":"First book"')
        expect(text).toContain('"applicationKey":"plugin:app"')
        expect(text).toContain('"projectTypeKey":"book"')
        expect(text).not.toContain('awaiting_confirmation')
        for (const change of [{ projectId: 'b' }, { projectId: undefined }, { conversationId: 'other' }]) {
            expect(projectContextPrompt({ ...options, ...change })).not.toContain('First book')
        }
        expect(projectContextPrompt(JSON.parse(JSON.stringify(options)))).not.toContain('First book')
    })
})

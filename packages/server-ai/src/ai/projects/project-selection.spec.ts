import type { IChatConversation, IXpert, ProjectSelection, TXpertChatSendRequest } from '@xpert-ai/contracts'
import { BadRequestException } from '@nestjs/common'
import { clearContextProject, projectSelectionSchema, resolveSendProjectSelection } from './project-selection'

describe('first-send Project intent', () => {
    const conversation = { id: 'conversation-1' } as IChatConversation
    const xpert = { options: { workspaceScope: { mode: 'project-required', onMissing: 'create' } } } as IXpert
    const request = (projectSelection?: ProjectSelection): TXpertChatSendRequest => ({
        action: 'send',
        projectSelection,
        message: { input: { input: 'Outline only' } }
    })

    it.each(['none', 'auto-new'] as const)('does not inherit old context or legacy projectId for %s', (mode) => {
        expect(
            resolveSendProjectSelection({ ...request({ mode }), projectId: 'stale-project' }, conversation, xpert)
        ).toEqual({ selection: { mode } })
    })

    it('retains new-project intent without binding stale context while confirmation is required', () => {
        const confirmed = {
            ...xpert,
            options: { workspaceScope: { mode: 'project-required' as const, onMissing: 'confirm' as const } }
        }
        expect(resolveSendProjectSelection(request({ mode: 'auto-new' }), conversation, confirmed)).toEqual({
            selection: { mode: 'auto-new' }
        })
    })

    it('uses only the explicitly selected existing Project', () => {
        expect(
            resolveSendProjectSelection(request({ mode: 'existing', projectId: 'selected' }), conversation, xpert)
        ).toEqual({ projectId: 'selected', selection: { mode: 'existing', projectId: 'selected' } })
    })

    it('requires the latest explicit auto-new selection for pending setup', () => {
        const pending: IChatConversation = {
            ...conversation,
            options: {
                projectCreation: { status: 'awaiting_confirmation' },
                projectSelection: { mode: 'auto-new' }
            }
        }
        const assistant = {
            ...xpert,
            options: { workspaceScope: { mode: 'project-required' as const, onMissing: 'confirm' as const } }
        }
        expect(resolveSendProjectSelection(request({ mode: 'auto-new' }), pending, assistant)).toEqual({
            selection: { mode: 'auto-new' }
        })
        expect(() => resolveSendProjectSelection(request({ mode: 'none' }), pending, assistant)).toThrow(
            BadRequestException
        )
        expect(() => resolveSendProjectSelection(request(), pending, assistant)).toThrow(BadRequestException)
        expect(() => resolveSendProjectSelection({ ...request(), projectId: 'stale' }, pending, assistant)).toThrow(
            BadRequestException
        )
    })

    it('rejects moving a pending setup to an existing Project', () => {
        const pending: IChatConversation = {
            ...conversation,
            options: {
                projectCreation: { status: 'awaiting_confirmation' },
                projectSelection: { mode: 'auto-new' }
            }
        }
        const assistant = {
            ...xpert,
            options: { workspaceScope: { mode: 'project-required' as const, onMissing: 'confirm' as const } }
        }
        expect(() =>
            resolveSendProjectSelection(request({ mode: 'existing', projectId: 'other' }), pending, assistant)
        ).toThrow(BadRequestException)
    })

    it('migrates an explicit legacy request projectId into an existing selection', () => {
        expect(resolveSendProjectSelection({ ...request(), projectId: ' legacy ' }, conversation, xpert)).toEqual({
            projectId: 'legacy',
            selection: { mode: 'existing', projectId: 'legacy' }
        })
    })

    it('reuses the first-send binding on an auto-new retry', () => {
        expect(
            resolveSendProjectSelection(request({ mode: 'auto-new' }), { ...conversation, projectId: 'created' }, xpert)
        ).toEqual({ projectId: 'created', selection: { mode: 'existing', projectId: 'created' } })
    })

    it.each<ProjectSelection>([{ mode: 'none' }, { mode: 'existing', projectId: 'different' }])(
        'rejects moving a bound conversation',
        (selection) => {
            expect(() =>
                resolveSendProjectSelection(request(selection), { ...conversation, projectId: 'original' }, xpert)
            ).toThrow()
        }
    )

    it('preserves an explicit no-Project conversation after reload even if the Assistant now defaults to auto-new', () => {
        const personal = { ...conversation, options: { projectSelection: { mode: 'none' as const } } }
        expect(resolveSendProjectSelection(request({ mode: 'auto-new' }), personal, xpert)).toEqual({
            selection: { mode: 'none' }
        })
    })

    it('rejects auto creation for an Assistant that did not opt in', () => {
        expect(() =>
            resolveSendProjectSelection(request({ mode: 'auto-new' }), conversation, { id: 'assistant' } as IXpert)
        ).toThrow()
    })

    it('rejects a project-required send without explicit projectSelection', () => {
        const confirmed = {
            ...xpert,
            options: { workspaceScope: { mode: 'project-required' as const, onMissing: 'confirm' as const } }
        }
        expect(() => resolveSendProjectSelection(request(), conversation, confirmed)).toThrow(BadRequestException)
        expect(
            resolveSendProjectSelection({ ...request(), projectId: 'legacy-project' }, conversation, confirmed)
        ).toEqual({
            projectId: 'legacy-project',
            selection: { mode: 'existing', projectId: 'legacy-project' }
        })
    })

    it('validates the discriminator and clears stale standard context fields', () => {
        expect(projectSelectionSchema.safeParse({ mode: 'existing' }).success).toBe(false)
        expect(projectSelectionSchema.safeParse({ mode: 'none', projectId: 'hidden' }).success).toBe(false)
        expect(
            clearContextProject({
                projectId: 'old',
                env: { projectId: 'old', workspaceId: 'workspace' },
                selectedText: 'keep'
            })
        ).toEqual({ env: { workspaceId: 'workspace' }, selectedText: 'keep' })
    })
})

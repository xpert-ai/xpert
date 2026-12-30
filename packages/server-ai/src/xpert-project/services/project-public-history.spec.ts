import { BadRequestException, ConflictException } from '@nestjs/common'
import { XpertProject } from '../entities/project.entity'
import { projectUpdatePatch } from './project-update'

describe('Public history consent', () => {
    const project = Object.assign(new XpertProject(), { isPublic: true, settings: { publicWorkbenchOnly: true } })
    const consent = {
        isPublic: true,
        publicWorkbenchOnly: true,
        publicConversationHistory: true,
        expectedIsPublic: true,
        expectedPublicWorkbenchOnly: true,
        expectedPublicConversationHistory: false
    }

    it('keeps legacy projects private until the owner explicitly confirms', () => {
        expect(projectUpdatePatch(project, { isPublic: true })).toEqual({ isPublic: true })
        expect(projectUpdatePatch(project, consent).settings).toEqual({
            publicWorkbenchOnly: true,
            publicConversationHistory: true
        })
        expect(() => projectUpdatePatch(project, { publicConversationHistory: true })).toThrow(BadRequestException)
        expect(() => projectUpdatePatch(project, { ...consent, expectedPublicConversationHistory: undefined })).toThrow(
            BadRequestException
        )
        expect(() => projectUpdatePatch(project, { ...consent, publicWorkbenchOnly: false })).toThrow(
            BadRequestException
        )
    })

    it('rejects stale confirmations and revokes history when switching scope or closing the project', () => {
        const shared = Object.assign(new XpertProject(), project, {
            settings: projectUpdatePatch(project, consent).settings
        })
        expect(() => projectUpdatePatch(shared, consent)).toThrow(ConflictException)
        expect(() =>
            projectUpdatePatch(shared, {
                isPublic: true,
                publicWorkbenchOnly: false,
                expectedIsPublic: true,
                expectedPublicWorkbenchOnly: true
            })
        ).toThrow(ConflictException)
        expect(projectUpdatePatch(shared, { isPublic: false }).settings?.publicConversationHistory).toBe(false)
        expect(
            projectUpdatePatch(shared, {
                ...consent,
                expectedPublicConversationHistory: true,
                publicConversationHistory: false
            }).settings?.publicConversationHistory
        ).toBe(false)
        expect(
            projectUpdatePatch(shared, {
                isPublic: true,
                publicWorkbenchOnly: false,
                expectedIsPublic: true,
                expectedPublicWorkbenchOnly: true,
                expectedPublicConversationHistory: true
            }).settings
        ).toEqual({ publicWorkbenchOnly: false, publicConversationHistory: false })
        expect(projectUpdatePatch(shared, { description: 'updated' })).toEqual({ description: 'updated' })
    })
})

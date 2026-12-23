import { ForbiddenException } from '@nestjs/common'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ApplicationTeamService } from './application-team.service'

const id = '00000000-0000-4000-8000-000000000001'
const other = '00000000-0000-4000-8000-000000000002'
const target = { pluginName: '@test/finance', appName: 'ledger', installationScope: 'organization' }
const expert = { ...target, key: 'assistant:primary', expertId: id }
function fixture() {
    const installation = {
        workspaceId: 'workspace',
        tenantId: 'tenant',
        organizationId: 'org',
        declaredScope: 'organization',
        xpertId: id,
        resourceRefs: { 'role:a': other }
    }
    const application = {
        ...target,
        scope: 'organization',
        displayName: 'Finance',
        config: {
            scope: 'organization',
            workspace: { name: 'private' },
            assistantSuite: { roles: [{ key: 'a', templateKey: 'auditor' }] }
        }
    }
    const apps = {
        installedTeam: jest.fn().mockResolvedValue({
            resolved: { application },
            installation,
            status: { status: 'ready', initializationAccess: 'allowed' }
        })
    }
    const access = { accessiblePublishedIds: jest.fn().mockResolvedValue(new Set([other])) }
    const sharing = {
        setupCapabilities: jest.fn().mockReturnValue({ canManage: false }),
        load: jest.fn(),
        assertManage: jest.fn(),
        get: jest.fn(),
        saveSelection: jest.fn(),
        candidates: jest.fn()
    }
    const marketplace = {
        findReviewableRequests: jest.fn(),
        approveRequest: jest.fn().mockResolvedValue({ status: 'approved' }),
        rejectRequest: jest.fn().mockResolvedValue({ status: 'rejected' }),
        requestAccess: jest.fn().mockResolvedValue({ status: 'requested', reason: 'private' })
    }
    const repository = {
        find: jest
            .fn()
            .mockResolvedValue(
                [id, other].map((id) => ({ id, slug: 'slug-' + id, title: 'User', workspaceId: 'workspace' }))
            ),
        manager: { find: jest.fn().mockResolvedValue([]) }
    }
    const service = new ApplicationTeamService(
        apps as never,
        access as never,
        sharing as never,
        marketplace as never,
        repository as never,
        {} as never
    )
    return { service, sharing, access, marketplace, repository }
}
describe('installed team discovery', () => {
    beforeEach(() => {
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('member')
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
    })
    afterEach(() => jest.restoreAllMocks())
    it('keeps installation health separate from each published grant and omits private fields', async () => {
        const { service, sharing, repository } = fixture()
        const result = await service.run('team', target)
        expect(result).toMatchObject({
            status: 'ready',
            canConfigure: false,
            members: [
                { primary: true, state: 'locked' },
                { primary: false, state: 'available', slug: 'slug-' + other }
            ]
        })
        expect(result).not.toHaveProperty('members.0.slug')
        expect(result).not.toHaveProperty('application.config.workspace')
        expect(sharing.load).not.toHaveBeenCalled()
        expect(repository.find).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.objectContaining({
                    organizationId: 'org',
                    tenantId: 'tenant',
                    active: true,
                    latest: true
                })
            })
        )
        repository.manager.find.mockResolvedValue([{ xpertId: id, status: 'requested' }])
        expect(await service.run('team', target)).toHaveProperty('members.0.state', 'pending')
    })
    it('only displays management on experts the current user can administer', async () => {
        const { service, sharing } = fixture()
        sharing.setupCapabilities.mockReturnValue({ canManage: true })
        sharing.load
            .mockResolvedValueOnce({ capabilities: { canManageAccess: true } })
            .mockRejectedValueOnce(new ForbiddenException())
        expect(await service.run('team', target)).toMatchObject({
            canConfigure: true,
            members: [{ canManage: true }, { canManage: false }]
        })
    })
    it('uses the existing review workflow for the bound expert and rejects stale or injected targets', async () => {
        const { service, marketplace, repository } = fixture()
        await expect(service.run('request-expert', { ...expert, reason: 'Audit' })).resolves.toEqual({
            status: 'requested'
        })
        expect(marketplace.requestAccess).toHaveBeenCalledWith(id, { reason: 'Audit' })
        for (const input of [
            { ...expert, expertId: other },
            { ...expert, installationScope: 'personal' },
            { ...expert, workspaceId: 'other' }
        ])
            await expect(service.run('request-expert', input)).rejects.toThrow()
        repository.find.mockResolvedValue([{ id, workspaceId: 'other' }])
        await expect(service.run('request-expert', expert)).rejects.toThrow(ForbiddenException)
        expect(marketplace.requestAccess).toHaveBeenCalledTimes(1)
    })
    const decision = { ...expert, requestId: other, decision: 'approve', submittedAt: '2026-01-01T12:00:00.000Z' }
    it('excludes ordinary users and non-managers from all review actions and counts', async () => {
        const { service, sharing, marketplace } = fixture()
        expect(await service.run('team', target)).not.toHaveProperty('members.0.pendingCount')
        for (const canManage of [false, true]) {
            sharing.setupCapabilities.mockReturnValue({ canManage })
            sharing.assertManage.mockRejectedValue(new ForbiddenException())
            await expect(service.run('expert-requests', expert)).rejects.toThrow(ForbiddenException)
            for (const choice of ['approve', 'reject'])
                await expect(service.run('review-expert-request', { ...decision, decision: choice })).rejects.toThrow(
                    ForbiddenException
                )
        }
        expect(marketplace.findReviewableRequests).not.toHaveBeenCalled()
        expect(marketplace.approveRequest).not.toHaveBeenCalled()
        expect(marketplace.rejectRequest).not.toHaveBeenCalled()
    })
    it('scopes counts, request fields and decisions to managed experts', async () => {
        const { service, sharing, marketplace, repository } = fixture()
        sharing.setupCapabilities.mockReturnValue({ canManage: true })
        sharing.load
            .mockResolvedValueOnce({ capabilities: { canManageAccess: true } })
            .mockRejectedValueOnce(new ForbiddenException())
        repository.manager.find.mockResolvedValueOnce([]).mockResolvedValueOnce([{ xpertId: id }])
        const view = await service.run('team', target)
        expect(view).toHaveProperty('members.0.pendingCount', 1)
        expect(view).not.toHaveProperty('members.1.pendingCount')
        marketplace.findReviewableRequests.mockResolvedValue([
            {
                id: other,
                reason: 'Audit',
                updatedAt: decision.submittedAt,
                requester: { firstName: 'Alice', email: 'local@example.com', tenantId: 'hidden' },
                xpert: { secret: true }
            }
        ])
        expect(await service.run('expert-requests', expert)).toEqual({
            requests: [
                {
                    id: other,
                    name: 'Alice',
                    email: 'local@example.com',
                    reason: 'Audit',
                    submittedAt: decision.submittedAt
                }
            ]
        })
        expect(marketplace.findReviewableRequests).toHaveBeenCalledWith(id)
        for (const invalid of [
            { expertId: other },
            { requesterId: id },
            { decision: 'grant' },
            { submittedAt: undefined },
            { organizationId: 'other' }
        ]) {
            await expect(service.run('review-expert-request', { ...decision, ...invalid })).rejects.toThrow()
        }
        expect(marketplace.approveRequest).not.toHaveBeenCalled()
        expect(await service.run('review-expert-request', decision)).toEqual({ status: 'approved' })
        expect(await service.run('review-expert-request', { ...decision, decision: 'reject' })).toEqual({
            status: 'rejected'
        })
        for (const decide of [marketplace.approveRequest, marketplace.rejectRequest])
            expect(decide).toHaveBeenCalledWith(other, undefined, { xpertId: id, submittedAt: decision.submittedAt })
    })
    it('returns the same direct and inherited access as assistant settings for an authorized installation manager', async () => {
        const { service, sharing } = fixture()
        const state = {
            capabilities: { canManageAccess: true, canUseGroups: true },
            organization: { name: 'Company' },
            users: [],
            groups: [],
            groupRevision: 'before',
            inherited: { workspace: { name: 'Team', organizationShared: false, memberCount: 2 } }
        }
        sharing.get.mockResolvedValue(state)
        expect(await service.run('expert-sharing', expert)).toEqual(state)
        expect(sharing.get).toHaveBeenCalledWith(id)
        await expect(service.run('expert-sharing', { ...expert, expertId: other })).rejects.toThrow(ForbiddenException)
        expect(sharing.get).toHaveBeenCalledTimes(1)
    })
    it('does not expose recipients to a reader or save outside the sharing service', async () => {
        const { service, sharing } = fixture()
        sharing.get.mockResolvedValue({ capabilities: { canManageAccess: false }, users: [{ email: 'private' }] })
        await expect(service.run('expert-sharing', expert)).rejects.toThrow(ForbiddenException)
        sharing.saveSelection.mockRejectedValue(new ForbiddenException())
        const delta = { add: [other], remove: [], groups: { groupIds: [], revision: 'revision' } }
        await expect(service.run('save-expert-sharing', { ...expert, ...delta })).rejects.toThrow(ForbiddenException)
        expect(sharing.saveSelection).toHaveBeenCalledWith(id, delta)
    })
})

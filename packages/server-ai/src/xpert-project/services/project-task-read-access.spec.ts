import { projectAuthorization } from '../../authorization/project-authorization.test-fixture'
import { ForbiddenException } from '@nestjs/common'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { timeline, files } from '../views/project-views'
import { withProjectViewRead } from './project-view-read-access'
import { authorizeTaskRuntimeRead, resolveTaskReadAccess } from './project-task-read-access'

it('uses the current membership for the exact project on each task and pipeline read', async () => {
    const actor = { userId: 'user', tenantId: 'tenant', organizationId: 'org' }
    const context = { actor, projectId: 'current' }
    const member = { role: 'editor' as const, archived: false, canManage: false, projectId: context.projectId }
    const access = {
        listReadable: jest
            .fn()
            .mockResolvedValueOnce([member])
            .mockResolvedValueOnce([{ ...member, projectId: 'other' }])
            .mockResolvedValueOnce([])
    }
    await expect(resolveTaskReadAccess(access, context, projectAuthorization)).resolves.toEqual({
        canEditPlan: true,
        canExecute: true,
        canManage: false
    })
    expect(access.listReadable).toHaveBeenCalledWith({ actor, projectIds: ['current'] })
    await expect(resolveTaskReadAccess(access, context, projectAuthorization)).rejects.toThrow(ForbiddenException)
    await expect(resolveTaskReadAccess(access, context, projectAuthorization)).rejects.toThrow(ForbiddenException)
})

afterEach(() => jest.restoreAllMocks())

it('authorizes only the matching timeline actor without refreshing the runner or borrowing owner rights', async () => {
    const actor = { userId: 'visitor', tenantId: 'tenant', organizationId: 'org' }
    const projectId = 'published'
    const access = { listReadable: jest.fn(), assertCanRead: jest.fn() }
    const scope = { ...actor, projectId, ownerId: 'owner', viewKey: timeline.viewKey, readActions: [] }
    jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue({
        id: actor.userId,
        tenantId: actor.tenantId,
        requestedOrganizationId: actor.organizationId,
        principalType: 'client_secret',
        resourceScope: { kind: 'project', projectId }
    })
    jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(actor.userId)
    jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(actor.tenantId)
    jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(actor.organizationId)
    await expect(
        withProjectViewRead(scope, async () => {
            await expect(
                resolveTaskReadAccess(access, { projectId, actor }, projectAuthorization)
            ).resolves.toMatchObject({
                canEditPlan: false,
                canExecute: false,
                canManage: false
            })
            await expect(authorizeTaskRuntimeRead(access, projectId, actor, projectAuthorization)).resolves.toEqual({
                canObserve: false
            })
            await expect(
                resolveTaskReadAccess(
                    access,
                    { projectId, actor: { ...actor, userId: scope.ownerId } },
                    projectAuthorization
                )
            ).rejects.toThrow(ForbiddenException)
            await expect(authorizeTaskRuntimeRead(access, 'other', actor, projectAuthorization)).rejects.toThrow(
                ForbiddenException
            )
            throw new Error('query stopped')
        })
    ).rejects.toThrow('query stopped')
    await expect(resolveTaskReadAccess(access, { projectId, actor }, projectAuthorization)).rejects.toThrow(
        ForbiddenException
    )
    await expect(
        withProjectViewRead({ ...scope, viewKey: files.viewKey }, () =>
            authorizeTaskRuntimeRead(access, projectId, actor, projectAuthorization)
        )
    ).rejects.toThrow(ForbiddenException)
    expect(access.listReadable).not.toHaveBeenCalled()
    expect(access.assertCanRead).not.toHaveBeenCalled()
})

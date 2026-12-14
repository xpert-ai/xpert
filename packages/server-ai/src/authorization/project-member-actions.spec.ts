import { ForbiddenException, Injectable } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { AuthorizationModule, AuthorizationService, PolicySource, type PolicyScope } from '@xpert-ai/server-core'
import { ProjectPolicy } from './project.policy'
import { projectMemberActions } from './project-member-actions'
import { resolveTaskReadAccess, authorizeTaskRuntimeRead } from '../xpert-project/services/project-task-read-access'
import { configurationMemberPermissions } from './project-configuration-access'
import { XpertProject } from '../xpert-project/entities/project.entity'

@Injectable()
class ProjectRestrictions extends PolicySource {
    readonly load = jest.fn(async (scope: PolicyScope) => ({
        ...scope,
        rules: [
            { action: 'task.read', effect: 'allow' },
            { action: 'task.update', effect: 'allow' },
            { action: 'task.update', effect: 'deny', subjectId: 'editor' },
            { action: 'project.configuration.read', effect: 'allow' }
        ]
    }))
}

describe('project permissions from the application authorization service', () => {
    const actor = { userId: 'editor', tenantId: 'tenant', organizationId: 'org' }
    const target = { projectId: 'project', actor }
    const project = Object.assign(new XpertProject(), {
        id: target.projectId,
        tenantId: actor.tenantId,
        organizationId: actor.organizationId,
        status: 'active'
    })
    const membership = { project, role: 'editor' as const }
    let app: TestingModule
    let service: AuthorizationService
    let source: ProjectRestrictions
    beforeAll(async () => {
        app = await Test.createTestingModule({
            imports: [AuthorizationModule.forRoot([ProjectPolicy], { source: ProjectRestrictions })]
        }).compile()
        service = app.get(AuthorizationService)
        source = app.get(PolicySource)
    })
    beforeEach(() => {
        source.load.mockClear()
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({ id: actor.userId, tenantId: actor.tenantId })
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(actor.organizationId)
    })
    afterEach(() => jest.restoreAllMocks())
    afterAll(async () => app.close())
    it('narrows task and pipeline projections together and rechecks revocation on the next read', async () => {
        const access = {
            listReadable: jest
                .fn()
                .mockResolvedValue([{ projectId: target.projectId, role: 'editor', archived: false, canManage: false }])
        }
        await expect(resolveTaskReadAccess(access, target, service)).resolves.toEqual({
            canEditPlan: false,
            canExecute: false,
            canManage: false
        })
        expect(source.load).toHaveBeenCalledTimes(1)
        expect(source.load).toHaveBeenCalledWith({
            tenantId: 'tenant',
            organizationId: 'org',
            resourceKind: 'project',
            resourceId: 'project'
        })
        source.load.mockImplementationOnce(async (scope) => ({ ...scope, rules: [] }))
        await expect(resolveTaskReadAccess(access, target, service)).rejects.toThrow(ForbiddenException)
        source.load.mockImplementationOnce(async (scope) => ({ ...scope, rules: [] }))
        await expect(
            authorizeTaskRuntimeRead(
                { assertCanRead: jest.fn().mockResolvedValue(membership) },
                target.projectId,
                actor,
                service
            )
        ).rejects.toThrow(ForbiddenException)
    })
    it('keeps management and owner features disabled when configuration updates are denied', async () => {
        const owner = { ...membership, role: 'owner' as const }
        await expect(configurationMemberPermissions(service, target, owner)).resolves.toEqual({
            canEdit: false,
            canManage: false,
            isOwner: false
        })
        await expect(configurationMemberPermissions(service, target, owner, 'instructions')).rejects.toThrow(
            ForbiddenException
        )
    })
    it('does not allow the caller to exchange actors, resources or organization scopes', async () => {
        await expect(
            projectMemberActions(service, { ...target, actor: { ...actor, userId: 'someone' } }, membership, [
                'task.read'
            ])
        ).rejects.toThrow(ForbiddenException)
        await expect(
            projectMemberActions(service, { ...target, projectId: 'other' }, membership, ['task.read'])
        ).resolves.toEqual({ 'task.read': false })
        await expect(
            projectMemberActions(service, { ...target, actor: { ...actor, organizationId: 'other' } }, membership, [
                'task.read'
            ])
        ).rejects.toThrow(ForbiddenException)
        expect(source.load).not.toHaveBeenCalled()
    })
})

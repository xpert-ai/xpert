import { Test, type TestingModule } from '@nestjs/testing'
import { AuthorizationService, ViewOperations } from '@xpert-ai/server-core'
import { AIPermissionsEnum, type IApiPrincipal, SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { files, timeline } from '../xpert-project/views/project-views'
import { aiAuthorization } from './ai-authorization'
import { ProjectAssistantRuntimeAccess, ProjectMembership, ProjectOperations } from './project.policy'

describe('resource policy for members and public project readers', () => {
    const project = {
        id: 'project',
        organizationId: 'org',
        tenantId: 'tenant',
        status: 'active',
        isPublic: true
    } as const
    const resource = { kind: 'project', projectId: project.id } as const
    const subject = { id: 'user', tenantId: project.tenantId }
    const access = new ProjectMembership(subject.id, { role: 'editor', project })
    const context = { organizationId: project.organizationId, access }
    let app: TestingModule
    let service: AuthorizationService
    beforeAll(async () => {
        app = await Test.createTestingModule({ imports: [aiAuthorization] }).compile()
        service = app.get(AuthorizationService)
    })
    afterAll(async () => app.close())

    it('evaluates multiple actions for a resolved membership without HTTP or another ACL query', async () => {
        const actions = ['task.read', 'task.update', 'pipeline.execute', 'file.delete', 'project.unknown'] as const
        const base = { subject, resource, context, actions }
        expect(await service.evaluateMany(base)).toEqual({
            'task.read': true,
            'task.update': true,
            'pipeline.execute': true,
            'file.delete': true,
            'project.unknown': false
        })
        const archived = new ProjectMembership(subject.id, {
            role: 'editor',
            project: { ...project, status: 'archived' }
        })
        expect(await service.evaluateMany({ ...base, context: { ...context, access: archived } })).toEqual({
            'task.read': true,
            'task.update': false,
            'pipeline.execute': false,
            'file.delete': false,
            'project.unknown': false
        })
    })
    it('rejects foreign, missing or serialized membership evidence', async () => {
        const base = { subject, resource, context, action: 'task.read' } as const
        for (const change of [
            { subject: { ...subject, id: 'other' } },
            { subject: { ...subject, tenantId: 'other' } },
            { resource: { ...resource, projectId: 'other' } },
            { context: { ...context, organizationId: null } },
            { context: { ...context, access: undefined } },
            { context: { ...context, access: { ...access } } }
        ])
            expect(await service.authorize({ ...base, ...change })).toEqual({ allowed: false })
    })

    it('authorizes Assistant runtime access through one Project action for members and PUBLIC visitors', async () => {
        const memberAccess = new ProjectAssistantRuntimeAccess('user', 'assistant', project, 'editor')
        await expect(
            service.authorize({
                subject,
                resource,
                action: ProjectOperations.UseAssistantRuntime,
                context: { organizationId: project.organizationId, access: memberAccess }
            })
        ).resolves.toMatchObject({ allowed: true, resourceId: project.id, role: 'editor' })

        const visitor: IApiPrincipal = {
            ...subject,
            principalType: 'client_secret',
            type: UserType.COMMUNICATION,
            clientSecretBindingType: SecretTokenBindingType.PUBLIC,
            clientSecretId: 'session',
            resourceScope: { kind: 'assistant', xpertId: 'assistant' },
            requestedOrganizationId: project.organizationId
        }
        const visitorAccess = new ProjectAssistantRuntimeAccess('user', 'assistant', project, 'visitor')
        const request = {
            subject: visitor,
            resource,
            action: ProjectOperations.UseAssistantRuntime,
            context: { organizationId: project.organizationId, access: visitorAccess }
        }
        await expect(service.authorize(request)).resolves.toMatchObject({
            allowed: true,
            resourceId: project.id,
            role: 'visitor'
        })

        for (const change of [
            { resource: { kind: 'project' as const, projectId: 'other' } },
            {
                context: {
                    ...request.context,
                    access: new ProjectAssistantRuntimeAccess('user', 'other', project, 'visitor')
                }
            },
            {
                context: {
                    ...request.context,
                    access: new ProjectAssistantRuntimeAccess(
                        'user',
                        'assistant',
                        { ...project, isPublic: false },
                        'visitor'
                    )
                }
            },
            { subject: { ...visitor, requestedOrganizationId: 'other' } }
        ])
            await expect(service.authorize({ ...request, ...change })).resolves.toEqual({ allowed: false })
    })

    it.each([timeline, files])(
        'restricts visitors to read operations on $slot even if given member facts',
        async (view) => {
            const visitor: IApiPrincipal = {
                ...subject,
                principalType: 'client_secret',
                type: UserType.COMMUNICATION,
                clientSecretBindingType: SecretTokenBindingType.PUBLIC,
                clientSecretId: 'session',
                resourceScope: resource,
                requestedOrganizationId: project.organizationId
            }
            const request = {
                subject: visitor,
                resource,
                action: ViewOperations.ReadData,
                context: {
                    ...context,
                    http: {
                        method: 'GET',
                        endpointPermission: AIPermissionsEnum.CHAT_VIEW,
                        params: { hostType: 'project', hostId: project.id, viewKey: view.viewKey },
                        queryKeys: [],
                        headerNames: []
                    }
                }
            }
            expect(await service.authorize(request)).toMatchObject({
                allowed: true,
                role: 'visitor',
                permission: AIPermissionsEnum.XPERT_PROJECT_VIEW
            })
            for (const action of [
                'file.update',
                'task.update',
                'conversation.read',
                ViewOperations.ExecuteAction
            ] as const)
                expect(await service.authorize({ ...request, action })).toEqual({ allowed: false })
            const http = request.context.http
            const allowed =
                view === timeline
                    ? ['pipeline-list', 'pipeline-rounds', 'pipeline-analytics', 'pipeline-graph']
                    : ['list', 'read', 'download']
            for (const actionKey of [
                ...allowed,
                'upload',
                'save',
                'delete',
                'pipeline-decision',
                'pipeline-template-versions',
                'pipeline-catalog',
                'unexpected',
                view === timeline ? 'list' : 'pipeline-list'
            ]) {
                const actionRequest = {
                    ...request,
                    action: ViewOperations.ExecuteAction,
                    context: { ...context, http: { ...http, method: 'POST', params: { ...http.params, actionKey } } }
                }
                expect((await service.authorize(actionRequest)).allowed).toBe(allowed.includes(actionKey))
            }
            const foreign = { ...http, params: { ...http.params, hostId: 'another-project' } }
            expect(await service.authorize({ ...request, context: { ...context, http: foreign } })).toEqual({
                allowed: false
            })
        }
    )
})

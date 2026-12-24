import { ProjectApplicationService } from './services/project-application.service'
jest.mock('./project.service', () => ({ XpertProjectService: class XpertProjectService {} }))

import { RequestContext } from '@xpert-ai/plugin-sdk'
import type { ConversationProjectMoveService } from './services/conversation-project-move'
import { XpertProjectWorkspaceFilesService } from './services/project-workspace-files.service'
import { XpertProjectInvitationService } from './services/project-invitation.service'
import { XpertProjectTypeService } from './services/project-type.service'
import { AIPermissionsEnum, SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { CommandBus } from '@nestjs/cqrs'
import { ForbiddenException } from '@nestjs/common'
import { VolumeClient } from '../shared/volume'
import { Test } from '@nestjs/testing'
import {
    XPERT_PROJECT_PERMISSION,
    XpertProjectAuthGuard,
    XpertProjectFeatureGuard,
    XpertProjectPermissionGuard
} from './guards'
import { XpertProjectController } from './project.controller'
import { XpertProjectService } from './project.service'
import {
    XpertProjectActivityService,
    XpertProjectAssetService,
    XpertProjectAutomationService,
    XpertProjectPlanService
} from './services'
import { XpertProjectAccessService } from './services/project-access.service'
import { XpertProjectContentService } from './services/project-content.service'
import { XpertProjectMembershipService } from './services/project-membership.service'

describe('XpertProjectController collaboration endpoints', () => {
    afterEach(() => jest.restoreAllMocks())

    it('requires create permission and accepts only the entry assistant for an App project preview', async () => {
        const types = { applicationAssistants: jest.fn().mockResolvedValue({ assistants: [] }) }
        expect(
            Reflect.getMetadata(XPERT_PROJECT_PERMISSION, XpertProjectController.prototype.applicationAssistants)
        ).toBe(AIPermissionsEnum.XPERT_PROJECT_CREATE)
        const module = Test.createTestingModule({
            controllers: [XpertProjectController],
            providers: [{ provide: XpertProjectTypeService, useValue: types }]
        }).useMocker(() => ({}))
        for (const guard of [XpertProjectAuthGuard, XpertProjectFeatureGuard, XpertProjectPermissionGuard]) {
            module.overrideGuard(guard).useValue({ canActivate: () => true })
        }
        const app = (await module.compile()).createNestApplication({ logger: false })
        try {
            await app.listen(0, '127.0.0.1')
            const url = (await app.getUrl()) + '/application-assistants'
            const id = '11111111-1111-4111-8111-111111111111'
            for (const query of ['', '?xpertId=invalid', '?xpertId=' + id + '&organizationId=other']) {
                expect((await fetch(url + query)).status).toBe(400)
            }
            expect(types.applicationAssistants).not.toHaveBeenCalled()
            expect((await fetch(url + '?xpertId=' + id)).status).toBe(200)
            expect(types.applicationAssistants).toHaveBeenCalledWith(id, 'preview')
        } finally {
            await app.close()
        }
    })

    it('creates an App project atomically from a validated entry assistant and trimmed name', async () => {
        const id = '11111111-1111-4111-8111-111111111111'
        const projectType = { applicationKey: 'example:app', projectTypeKey: 'case' }
        const types = {
            applicationAssistants: jest.fn().mockResolvedValue({
                projectType,
                installationId: 'installed',
                assistants: ['primary', id, 'audit'].map((item) => ({ id: item, name: item }))
            })
        }
        const projectApplication = { create: jest.fn().mockResolvedValue({ id: 'project-created', name: 'Named' }) }
        expect(
            Reflect.getMetadata(XPERT_PROJECT_PERMISSION, XpertProjectController.prototype.createFromApplication)
        ).toBe(AIPermissionsEnum.XPERT_PROJECT_CREATE)
        const module = Test.createTestingModule({
            controllers: [XpertProjectController],
            providers: [
                { provide: XpertProjectTypeService, useValue: types },
                { provide: ProjectApplicationService, useValue: projectApplication }
            ]
        }).useMocker(() => ({}))
        for (const guard of [XpertProjectAuthGuard, XpertProjectFeatureGuard, XpertProjectPermissionGuard]) {
            module.overrideGuard(guard).useValue({ canActivate: () => true })
        }
        const app = (await module.compile()).createNestApplication({ logger: false })
        try {
            await app.listen(0, '127.0.0.1')
            const url = (await app.getUrl()) + '/from-application'
            const post = (body: unknown) =>
                fetch(url, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify(body)
                })
            for (const invalid of [
                {},
                { xpertId: 'invalid', name: 'Valid' },
                { xpertId: id, name: '   ' },
                { xpertId: id, name: 'a'.repeat(121) },
                { xpertId: id, name: 'Valid', projectType: { ...projectType, xpertIds: ['foreign'] } },
                { xpertId: id, name: 'Valid', xpertIds: ['foreign'] }
            ]) {
                expect((await post(invalid)).status).toBe(400)
            }
            expect(types.applicationAssistants).not.toHaveBeenCalled()
            expect(projectApplication.create).not.toHaveBeenCalled()
            for (const target of [
                { ...projectType, applicationKey: 'other' },
                { ...projectType, projectTypeKey: 'other' }
            ]) {
                expect((await post({ xpertId: id, name: 'Wrong', projectType: target })).status).toBe(409)
            }
            expect(projectApplication.create).not.toHaveBeenCalled()
            expect((await post({ xpertId: id, name: '  Named project  ', projectType })).status).toBe(201)
            expect((await post({ xpertId: id, name: '  Named project  ' })).status).toBe(201)
            expect(projectApplication.create).toHaveBeenCalledTimes(2)
            expect(types.applicationAssistants).toHaveBeenCalledWith(id, undefined)
            expect(projectApplication.create).toHaveBeenCalledWith(
                {
                    name: 'Named project',
                    projectType,
                    xpertIds: ['primary', id, 'audit']
                },
                'installed'
            )
            expect((await post({ xpertId: id, name: 'Subset', xpertIds: [] })).status).toBe(400)
            types.applicationAssistants.mockResolvedValueOnce({
                projectType,
                installationId: 'installed',
                assistants: [{ id, name: 'Entry' }]
            })
            expect((await post({ xpertId: id, name: 'Subset', xpertIds: [id] })).status).toBe(201)
            expect(types.applicationAssistants).toHaveBeenLastCalledWith(id, [id])
            expect(projectApplication.create).toHaveBeenLastCalledWith(
                { name: 'Subset', projectType, xpertIds: [id] },
                'installed'
            )
        } finally {
            await app.close()
        }
    })

    it('requires Project management access to bind or remove Xperts', () => {
        expect(Reflect.getMetadata(XPERT_PROJECT_PERMISSION, XpertProjectController.prototype.updateXperts)).toBe(
            AIPermissionsEnum.XPERT_PROJECT_MANAGE
        )
        expect(Reflect.getMetadata(XPERT_PROJECT_PERMISSION, XpertProjectController.prototype.removeXpert)).toBe(
            AIPermissionsEnum.XPERT_PROJECT_MANAGE
        )
    })

    it('creates and moves only when the caller passes the explicit source and confirmation', async () => {
        const project = { id: 'project' }
        const moves = { confirm: jest.fn().mockResolvedValue({ projectId: project.id }) }
        const service = { findOne: jest.fn().mockResolvedValue(project), createProject: jest.fn() }
        const controller = createController(service, {}, {}, {}, {}, {}, moves)
        const source = {
            moveFromConversationId: 'conversation',
            requestId: 'request',
            threadId: 'thread',
            shareHistory: true as const
        }
        await expect(controller.create({ ...source, name: 'Sales' })).resolves.toBe(project)
        expect(moves.confirm).toHaveBeenCalledWith({ ...source, target: { mode: 'create', name: 'Sales' } })
        expect(service.createProject).not.toHaveBeenCalled()
    })

    it('passes creation seeds to the service and records the complete initialized member count', async () => {
        const project = {
            id: 'project',
            ownerId: 'owner',
            name: 'Project',
            xperts: [{ id: 'root' }, { id: 'child' }, { id: 'leaf' }]
        }
        const service = {
            createProject: jest.fn().mockResolvedValue(project),
            findOne: jest.fn().mockResolvedValue(project),
            addXpert: jest.fn()
        }
        const plans = { ensureDefaults: jest.fn() }
        const activity = { record: jest.fn() }
        const controller = createController(service, {}, {}, {}, plans, activity)
        await expect(controller.create({ name: 'Project', xpertIds: ['root'] })).resolves.toBe(project)
        expect(service.createProject).toHaveBeenCalledWith(expect.objectContaining({ xpertIds: ['root'] }), undefined)
        expect(service.addXpert).not.toHaveBeenCalled()
        expect(activity.record).toHaveBeenCalledWith(
            'project',
            expect.objectContaining({
                payload: expect.objectContaining({ xpertCount: 3 })
            })
        )
    })

    it('preserves route and permission metadata on extracted planning endpoints', () => {
        const method = XpertProjectController.prototype.createTask
        expect(Reflect.getMetadata('path', method)).toBe(':id/tasks')
        expect(Reflect.getMetadata(XPERT_PROJECT_PERMISSION, method)).toBe(AIPermissionsEnum.XPERT_PROJECT_EDIT)
    })

    it.each([false, true])('projects list and detail responses using XPERT_VIEW permission (%s)', async (canView) => {
        jest.spyOn(RequestContext, 'hasPermission').mockImplementation(
            (permission) => permission === AIPermissionsEnum.XPERT_VIEW && canView
        )
        const assistant = {
            id: 'assistant',
            name: 'Bid Assistant',
            slug: 'bid',
            graph: { nodes: [{ key: 'private-node' }], connections: [] },
            agent: { prompt: 'private prompt' },
            copilotModel: { model: 'private model' },
            options: { templateSource: { templateId: 'private-template' }, workspaceScope: 'user' }
        }
        const project = {
            id: 'project',
            name: 'Bid project',
            ownerId: 'owner',
            organizationId: 'org',
            status: 'active',
            applicationKey: 'bid',
            projectTypeKey: 'tender',
            settings: { instruction: 'private instruction' },
            copilotModel: { model: 'private model' },
            copilotModelId: 'model-id',
            workspace: { id: 'private-workspace' },
            xperts: [assistant]
        }
        const service = {
            findAvailableForXpert: jest.fn().mockResolvedValue({ items: [project], total: 5 }),
            findAllMy: jest.fn().mockResolvedValue({ items: [project], total: 5 }),
            findOne: jest.fn().mockResolvedValue(project)
        }
        const controller = createController(service)
        const available = await controller.findAvailable('assistant')
        const mine = await controller.findAllMyProjects({ take: 25, skip: 0, order: {}, where: {}, withDeleted: false })
        const detail = await controller.getXpertProject('project')
        expect(available.total).toBe(5)
        expect(mine.total).toBe(5)
        for (const output of [available.items[0], mine.items[0], detail]) {
            expect(output).toMatchObject({
                id: 'project',
                name: 'Bid project',
                ownerId: 'owner',
                organizationId: 'org',
                applicationKey: 'bid',
                projectTypeKey: 'tender',
                xperts: [{ id: 'assistant', name: 'Bid Assistant' }]
            })
            if (canView) {
                expect(output).toMatchObject({ settings: project.settings, copilotModel: project.copilotModel })
                expect(output.xperts[0]).toMatchObject({ graph: assistant.graph, agent: assistant.agent })
            } else {
                for (const key of ['settings', 'copilotModel', 'copilotModelId', 'workspace'])
                    expect(output).not.toHaveProperty(key)
                for (const key of ['graph', 'agent', 'copilotModel', 'options.templateSource'])
                    expect(output.xperts[0]).not.toHaveProperty(key)
            }
        }
        expect(project.settings.instruction).toBe('private instruction')
        expect(assistant.graph.nodes).toEqual([{ key: 'private-node' }])
    })

    it('normalizes the available Project query for the selected Xpert', async () => {
        const service = { findAvailableForXpert: jest.fn().mockResolvedValue({ items: [], total: 0 }) }
        const controller = createController(service)

        await expect(controller.findAvailable('  xpert-1  ', 'active', '-2', '500')).resolves.toEqual({
            items: [],
            total: 0
        })

        expect(service.findAvailableForXpert).toHaveBeenCalledWith({
            xpertId: 'xpert-1',
            filter: { applicationKey: undefined, projectTypeKey: undefined, search: undefined, unclassified: false },
            status: 'active',
            skip: 0,
            take: 100
        })
    })

    it('uses the Assistant credential scope for the public Project directory and rejects forged scopes', async () => {
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue({
            type: UserType.COMMUNICATION,
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.PUBLIC,
            resourceScope: { kind: 'assistant', xpertId: ' assistant-public ' }
        })
        const service = {
            findPublicAssistantProjects: jest.fn().mockResolvedValue({
                items: [{ id: 'public-project', name: 'Public dashboard' }],
                total: 1
            })
        }
        const controller = createController(service)

        await expect(
            controller.findAvailable(
                undefined,
                'archived',
                '10',
                '500',
                undefined,
                undefined,
                undefined,
                'true',
                'true'
            )
        ).resolves.toEqual({
            items: [{ id: 'public-project', name: 'Public dashboard' }],
            total: 1
        })
        expect(service.findPublicAssistantProjects).toHaveBeenCalledWith({
            xpertId: 'assistant-public',
            filter: { applicationKey: undefined, projectTypeKey: undefined, search: undefined, unclassified: true },
            skip: 10,
            take: 100
        })

        await expect(controller.findAvailable('assistant-forged')).rejects.toThrow(ForbiddenException)
        expect(service.findPublicAssistantProjects).toHaveBeenCalledTimes(1)
    })

    it('rejects a restricted session without a bound Assistant before either directory lookup', async () => {
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue({
            type: UserType.COMMUNICATION,
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.PUBLIC_XPERT,
            resourceScope: { kind: 'assistant', xpertId: ' ' }
        })
        const service = { findPublicAssistantProjects: jest.fn(), findAvailableForXpert: jest.fn() }
        await expect(createController(service).findAvailable('requested')).rejects.toThrow(ForbiddenException)
        expect(service.findPublicAssistantProjects).not.toHaveBeenCalled()
        expect(service.findAvailableForXpert).not.toHaveBeenCalled()
    })

    it('keeps delegated users on the member directory with their project permissions', async () => {
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue({
            type: UserType.USER,
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
            resourceScope: { kind: 'assistant', xpertId: 'assistant' }
        })
        const service = {
            findPublicAssistantProjects: jest.fn(),
            findAvailableForXpert: jest.fn().mockResolvedValue({ items: [], total: 0 })
        }
        await createController(service).findAvailable('assistant')
        expect(service.findAvailableForXpert).toHaveBeenCalledWith(expect.objectContaining({ xpertId: 'assistant' }))
        expect(service.findPublicAssistantProjects).not.toHaveBeenCalled()
    })

    it('reports a member as read-only and delegates membership mutations', async () => {
        const accessService = {
            assertCanRead: jest.fn().mockResolvedValue({
                project: { id: 'project-1', status: 'active' },
                role: 'member'
            })
        }
        const membershipService = {
            add: jest.fn().mockResolvedValue({ id: 'membership-1' }),
            updateRole: jest.fn(),
            remove: jest.fn()
        }
        const controller = createController({}, accessService, membershipService)

        await expect(controller.getAccess('project-1')).resolves.toEqual({
            role: 'member',
            capabilities: { canRead: true, canEdit: false, canManage: false, canUse: true }
        })
        await controller.addMember('project-1', { userId: 'user-2' })
        expect(membershipService.add).toHaveBeenCalledWith('project-1', 'user-2', 'member')
    })

    it('delegates Project instructions and skills to the governed Content service', async () => {
        const contentService = {
            readInstructions: jest.fn().mockResolvedValue({ content: 'Ship safely' }),
            updateInstructions: jest.fn().mockResolvedValue({ content: 'Ship now' }),
            listSkills: jest.fn().mockResolvedValue({ items: [], total: 0 })
        }
        const controller = createController({}, {}, {}, contentService)

        await expect(controller.getInstructions('project-1')).resolves.toEqual({ content: 'Ship safely' })
        await expect(controller.updateInstructions('project-1', { content: 'Ship now' })).resolves.toEqual({
            content: 'Ship now'
        })
        await expect(controller.getProjectSkills('project-1')).resolves.toEqual({ items: [], total: 0 })

        expect(contentService.readInstructions).toHaveBeenCalledWith('project-1')
        expect(contentService.updateInstructions).toHaveBeenCalledWith('project-1', 'Ship now')
        expect(contentService.listSkills).toHaveBeenCalledWith('project-1')
    })
})

function createController(
    service: object,
    accessService: object = {},
    membershipService: object = {},
    contentService: object = {},
    planService: object = {},
    activityService: object = {},
    conversationMoves: object = {}
) {
    return new XpertProjectController(
        service as XpertProjectService,
        {} as XpertProjectTypeService,
        {} as CommandBus,
        planService as XpertProjectPlanService,
        activityService as XpertProjectActivityService,
        {} as XpertProjectAssetService,
        {} as XpertProjectAutomationService,
        accessService as XpertProjectAccessService,
        contentService as XpertProjectContentService,
        membershipService as XpertProjectMembershipService,
        {} as XpertProjectInvitationService,
        {} as XpertProjectWorkspaceFilesService,
        {} as VolumeClient,
        conversationMoves as ConversationProjectMoveService,
        new ProjectApplicationService(
            service as XpertProjectService,
            planService as XpertProjectPlanService,
            activityService as XpertProjectActivityService,
            membershipService as XpertProjectMembershipService,
            {} as VolumeClient,
            conversationMoves as ConversationProjectMoveService
        )
    )
}

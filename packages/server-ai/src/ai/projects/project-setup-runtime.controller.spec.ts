jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { randomUUID } from 'node:crypto'
import { Test } from '@nestjs/testing'
import { CommandBus } from '@nestjs/cqrs'
import { ForbiddenException } from '@nestjs/common'
import { AIPermissionsEnum, SecretTokenBindingType, UserType, type IApiPrincipal } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { InteractiveProjectAuthGuard } from './interactive-project-auth.guard'
import { InteractiveProjectAccess } from './interactive-project-access'
import { ManualProjectService } from './manual-project.service'
import { ProjectSetupRuntimeController } from './project-setup-runtime.controller'
import { XpertProjectFeatureGuard, XpertProjectPermissionGuard } from '../../xpert-project/guards'
import { XpertProjectTypeService } from '../../xpert-project/services/project-type.service'
import { ProjectPipelineSetupService } from '../../xpert-project/pipeline/setup/project-setup.service'
import { ProjectPipelineCatalogService } from '../../xpert-project/pipeline/configuration/pipeline-catalog.service'

describe('AI project setup entry', () => {
    const id = randomUUID(),
        tenantId = randomUUID(),
        org = randomUUID(),
        entryXpertId = randomUUID(),
        projectId = randomUUID()
    const principal: IApiPrincipal = {
        id,
        tenantId,
        type: UserType.USER,
        principalType: 'client_secret',
        clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
        requestedOrganizationId: org,
        resourceScope: { kind: 'assistant', xpertId: entryXpertId },
        grantSource: { kind: 'assistant' }
    }
    const input = {
        requestId: randomUUID(),
        entryXpertId,
        projectType: { applicationKey: 'demo:app', projectTypeKey: 'sample' }
    }
    const commands = { execute: jest.fn().mockRejectedValue(new ForbiddenException()) }
    const feature = { canActivate: jest.fn().mockResolvedValue(true) }
    const permissions = { assertPermission: jest.fn().mockResolvedValue(true) }
    const setup = { preview: jest.fn().mockResolvedValue({}) }
    let controller: ProjectSetupRuntimeController
    beforeAll(async () => {
        const module = await Test.createTestingModule({
            controllers: [ProjectSetupRuntimeController],
            providers: [
                InteractiveProjectAccess,
                { provide: ManualProjectService, useValue: {} },
                { provide: CommandBus, useValue: commands },
                { provide: XpertProjectFeatureGuard, useValue: feature },
                { provide: XpertProjectPermissionGuard, useValue: permissions },
                { provide: XpertProjectTypeService, useValue: {} },
                { provide: ProjectPipelineSetupService, useValue: setup },
                { provide: ProjectPipelineCatalogService, useValue: {} }
            ]
        })
            .overrideGuard(InteractiveProjectAuthGuard)
            .useValue({ canActivate: () => true })
            .compile()
        controller = module.get(ProjectSetupRuntimeController)
    })
    beforeEach(() => {
        jest.clearAllMocks()
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(org)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(id)
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({ id, tenantId, type: UserType.USER })
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(principal)
    })
    afterEach(() => jest.restoreAllMocks())
    it.each<Partial<IApiPrincipal>>([
        { principalType: 'api_key' },
        { clientSecretBindingType: SecretTokenBindingType.PUBLIC },
        { clientSecretBindingType: SecretTokenBindingType.USER_CONVERSATION },
        { clientSecretBindingType: SecretTokenBindingType.ENTERPRISE_XPERT },
        { type: UserType.COMMUNICATION },
        { requestedOrganizationId: randomUUID() },
        { id: randomUUID() },
        { tenantId: randomUUID() },
        { grantSource: { kind: 'conversation', conversationId: randomUUID(), requesterXpertId: randomUUID() } },
        { grantSource: { kind: 'project', projectId } },
        { resourceScope: { kind: 'assistant', xpertId: randomUUID() } }
    ])('rejects a different identity, scope or audience before forwarding %#', async (override) => {
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue({ ...principal, ...override })
        await expect(controller.preview(input)).rejects.toThrow(ForbiddenException)
        expect(commands.execute).not.toHaveBeenCalled()
        expect(setup.preview).not.toHaveBeenCalled()
    })
    it('rejects cross-project access and never falls back after a current identity lookup fails', async () => {
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue({
            ...principal,
            grantSource: { kind: 'project', projectId }
        })
        await expect(controller.existing(randomUUID(), input)).rejects.toThrow(ForbiddenException)
        expect(commands.execute).not.toHaveBeenCalled()
        await expect(controller.existing(projectId, input)).rejects.toThrow(ForbiddenException)
        expect(commands.execute).toHaveBeenCalledTimes(1)
        expect(setup.preview).not.toHaveBeenCalled()
    })
    it('binds manual creation to the exact Assistant and requires a new user identity for Project grants', async () => {
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue({
            ...principal,
            grantSource: { kind: 'project', projectId }
        })
        await expect(controller.listTypes(randomUUID(), 'creation')).rejects.toThrow(ForbiddenException)
        expect(commands.execute).not.toHaveBeenCalled()
        await expect(controller.listTypes(entryXpertId, 'creation')).rejects.toThrow(ForbiddenException)
        expect(commands.execute).toHaveBeenCalledTimes(1)
        expect(permissions.assertPermission).not.toHaveBeenCalled()
    })
    it('checks current creation permission before forwarding an interactive login', async () => {
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        permissions.assertPermission.mockRejectedValueOnce(new ForbiddenException())
        await expect(controller.preview(input)).rejects.toThrow(ForbiddenException)
        expect(feature.canActivate).toHaveBeenCalled()
        expect(permissions.assertPermission).toHaveBeenCalledWith(AIPermissionsEnum.XPERT_PROJECT_CREATE, undefined)
        expect(setup.preview).not.toHaveBeenCalled()
    })
})

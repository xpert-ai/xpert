jest.mock('../../assistant-binding/assistant-binding.service', () => ({ AssistantBindingService: class {} }))
jest.mock('../../skill-package/skill-package.service', () => ({ SkillPackageService: class {} }))
jest.mock('../../prompt-workflow/prompt-workflow.service', () => ({ PromptWorkflowService: class {} }))

import { ForbiddenException } from '@nestjs/common'
import { SecretTokenBindingType, UserType, WorkflowNodeTypeEnum, type IApiPrincipal } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { PublishedXpertAccessService } from '../published-access/index'
import { PublicRuntimeCapabilitiesService } from './public-runtime-capabilities.service'
import { RuntimeCapabilitiesService } from './runtime-capabilities.service'
import { RuntimeCommandService } from './runtime-command.service'
import { Xpert } from '../xpert.entity'

describe('public runtime capability discovery', () => {
    let publication: Xpert, principal: IApiPrincipal, service: RuntimeCapabilitiesService
    const workspaceRead = jest.fn(),
        preferences = jest.fn(),
        projectRead = jest.fn(),
        projectSkills = jest.fn()
    const skills = jest.fn(async () => [])
    const commandProfile = jest.fn(async () => ({
        hasProfile: false,
        xpertCommands: [],
        workspaceCommands: [],
        preferredSkillEntries: [],
        skillEntries: []
    }))
    beforeEach(() => {
        jest.clearAllMocks()
        principal = {
            id: 'visitor',
            tenantId: 'tenant',
            type: UserType.COMMUNICATION,
            principalType: 'client_secret',
            clientSecretId: 'session',
            clientSecretBindingType: SecretTokenBindingType.PUBLIC_XPERT,
            resourceScope: { kind: 'assistant', xpertId: 'assistant' },
            requestedOrganizationId: 'org'
        }
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockImplementation(() => principal)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('visitor')
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        publication = Object.assign(new Xpert(), {
            id: 'assistant',
            tenantId: 'tenant',
            organizationId: 'org',
            workspaceId: 'workspace',
            latest: true,
            active: true,
            publishAt: new Date(),
            app: { enabled: true, public: true },
            agent: { key: 'main' },
            graph: {
                nodes: [
                    {
                        key: 'skills',
                        type: 'workflow',
                        entity: {
                            type: WorkflowNodeTypeEnum.MIDDLEWARE,
                            provider: 'skillsMiddleware',
                            options: { skills: ['selected'], autoDiscovery: true }
                        }
                    }
                ],
                connections: [{ type: 'workflow', from: 'main', to: 'skills' }]
            }
        })
        const published = new PublishedXpertAccessService({ findOne: async () => publication } as never)
        const publicCapabilities = new PublicRuntimeCapabilitiesService(published, {} as never)
        jest.spyOn(publicCapabilities, 'findSkills').mockImplementation(skills)
        service = new RuntimeCapabilitiesService(
            { get: () => null } as never,
            { getAllByWorkspaceForRuntime: workspaceRead } as never,
            new RuntimeCommandService(),
            { resolveRuntimeCommandProfile: commandProfile } as never,
            { getUserPreferenceByAssistantId: preferences } as never,
            { assertAllowed: projectRead } as never,
            { listSkills: projectSkills } as never,
            publicCapabilities
        )
    })
    afterEach(() => jest.restoreAllMocks())
    it('uses the live published selection without opening authoring workspace inventories', async () => {
        const stale = { ...publication, workspaceId: 'untrusted-workspace', graph: undefined }
        const result = await service.getRuntimeCapabilities(stale)
        expect(result.skills).toEqual([])
        expect(skills).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'workspace' }), {
            skillIds: new Set(['selected']),
            repositoryDefaults: []
        })
        expect(workspaceRead).not.toHaveBeenCalled()
        expect(preferences).not.toHaveBeenCalled()
        expect(projectRead).not.toHaveBeenCalled()
        expect(projectSkills).not.toHaveBeenCalled()
        expect(commandProfile).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: undefined }))
        expect(RequestContext.currentApiPrincipal()).toBe(principal)
    })
    it('validates a public Project through the read-only public binding before exposing capabilities', async () => {
        projectRead.mockResolvedValue({ project: { id: 'public-project', name: 'Public Project' }, role: 'assistant' })
        const result = await service.getRuntimeCapabilities(publication, undefined, 'public-project')
        expect(result.skills).toEqual([])
        expect(skills).toHaveBeenCalledWith(expect.objectContaining({ id: 'assistant', workspaceId: 'workspace' }), {
            skillIds: new Set(['selected']),
            repositoryDefaults: []
        })
        expect(workspaceRead).not.toHaveBeenCalled()
        expect(projectSkills).not.toHaveBeenCalled()
        expect(preferences).not.toHaveBeenCalled()
        expect(commandProfile).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: undefined }))
        expect(projectRead).toHaveBeenCalledWith('public-project', 'assistant')

        projectRead.mockRejectedValueOnce(new ForbiddenException())
        await expect(service.getRuntimeCapabilities(publication, undefined, 'private-project')).rejects.toThrow(
            ForbiddenException
        )
        await expect(service.getRuntimeCapabilities({ ...publication, id: 'other' })).rejects.toThrow(
            ForbiddenException
        )
        expect(skills).toHaveBeenCalledTimes(1)
        expect(projectRead).toHaveBeenCalledWith('private-project', 'assistant')
    })
    it('rechecks revoked public access even with an old Assistant object', async () => {
        const stale = { ...publication, app: { enabled: true, public: true } }
        publication.app.public = false
        await expect(service.getRuntimeCapabilities(stale)).rejects.toThrow(ForbiddenException)
        expect(skills).not.toHaveBeenCalled()
    })
})

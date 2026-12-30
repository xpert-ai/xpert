jest.mock('./project-configuration-connectors.adapter', () => ({
    ProjectConfigurationConnectorsAdapter: class ProjectConfigurationConnectorsAdapter {}
}))
jest.mock('./project-configuration-automation.adapter', () => ({
    ProjectConfigurationAutomationAdapter: class ProjectConfigurationAutomationAdapter {}
}))
jest.mock('./project-configuration-editors.adapter', () => ({
    ProjectConfigurationEditorsAdapter: class ProjectConfigurationEditorsAdapter {}
}))
jest.mock('../../project.service', () => ({ XpertProjectService: class XpertProjectService {} }))
import { SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { AuthorizationModule, AuthorizationService, type PolicyScope } from '@xpert-ai/server-core'
import { ProjectPolicy } from '../../../authorization/project.policy'
import { projectHostPermissions } from '../../../view-extension/hosts/project-view-access'
import { configuration } from '../../views/project-views'
import { withProjectViewRead } from '../../services/project-view-read-access'
import { ProjectConfigurationEditorsAdapter } from './project-configuration-editors.adapter'
import { ProjectConfigurationAutomationAdapter } from './project-configuration-automation.adapter'
import { ProjectConfigurationConnectorsAdapter } from './project-configuration-connectors.adapter'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import type { ProjectConfigurationScope } from '@xpert-ai/plugin-sdk'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ProjectConfigurationRuntimeService } from './project-configuration-runtime.service'
import { XpertProjectAccessService } from '../../services/project-access.service'
import { XpertProjectContentService } from '../../services/project-content.service'
import { XpertProjectMembershipService } from '../../services/project-membership.service'
import { ProjectConfigurationService } from '../project-configuration.service'
import { XpertProjectService } from '../../project.service'
import { XpertTask } from '../../../xpert-task/xpert-task.entity'

const context: ProjectConfigurationScope = {
    actor: { tenantId: 'tenant', organizationId: 'organization', userId: 'user' },
    projectId: 'project',
    assistantId: 'assistant'
}
async function fixture() {
    const denied = new Set<string>()
    class Source {
        async load(scope: PolicyScope) {
            return {
                ...scope,
                rules: [
                    { action: 'project.configuration.read', effect: 'allow' },
                    { action: 'project.configuration.update', effect: 'allow' },
                    ...Array.from(denied, (action) => ({ action, effect: 'deny' }))
                ]
            }
        }
    }
    const accessValue = {
        project: {
            id: 'project',
            tenantId: 'tenant',
            organizationId: 'organization',
            name: 'Project',
            ownerId: 'user',
            isPublic: false,
            status: 'active'
        },
        role: 'owner'
    }
    const access = {
        assertCanRead: jest.fn().mockResolvedValue(accessValue),
        assertCanUseXpert: jest.fn().mockResolvedValue(accessValue)
    }
    const content = {
        readInstructions: jest.fn().mockResolvedValue({ content: 'Instructions' }),
        listSkills: jest.fn().mockResolvedValue({ items: [] }),
        configurationSkills: jest
            .fn()
            .mockResolvedValue([{ name: 'Review cs-x-private', enabled: true, source: 'private' }]),
        updateInstructions: jest.fn().mockResolvedValue({ content: 'Updated' }),
        uploadSkills: jest.fn()
    }
    const builder = {
        leftJoin: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue({
            name: 'Demo private@example.test',
            isPublic: true,
            status: 'active',
            settings: 'private',
            xperts: [{ id: 'private', title: 'Assistant ghp_private', draft: 'private' }]
        })
    }
    const manager = {
        createQueryBuilder: () => builder,
        find: jest
            .fn()
            .mockResolvedValueOnce([{ role: 'member', userId: 'private', email: 'private' }])
            .mockResolvedValueOnce([
                {
                    name: 'Run Bearer private',
                    prompt: 'private',
                    status: 'scheduled',
                    options: 'private',
                    schedule: '0 * * * *'
                }
            ])
    }
    const tasks = { manager, findAndCount: jest.fn().mockResolvedValue([[], 0]) }
    const editors = { get: jest.fn().mockResolvedValue(null), update: jest.fn() }
    const automations = { listAutomations: jest.fn().mockResolvedValue(null) }
    const connectors = { listConnectors: jest.fn().mockResolvedValue(null) }
    const module = await Test.createTestingModule({
        imports: [AuthorizationModule.forRoot([ProjectPolicy], { source: Source })],
        providers: [
            ProjectConfigurationRuntimeService,
            { provide: ProjectConfigurationEditorsAdapter, useValue: editors },
            { provide: ProjectConfigurationAutomationAdapter, useValue: automations },
            { provide: ProjectConfigurationConnectorsAdapter, useValue: connectors },
            { provide: XpertProjectAccessService, useValue: access },
            { provide: XpertProjectContentService, useValue: content },
            { provide: XpertProjectMembershipService, useValue: { list: jest.fn().mockResolvedValue([]) } },
            {
                provide: ProjectConfigurationService,
                useValue: {
                    sharedTaskDuration: jest.fn().mockResolvedValue(3600),
                    get: jest.fn().mockResolvedValue({
                        projectType: { applicationKey: 'coding', projectTypeKey: 'coding' },
                        revision: 3,
                        effectiveValues: { deliveryMode: 'local' },
                        taskExecution: {
                            effectiveMaxDurationSeconds: 7200,
                            tenantMaxDurationSeconds: 14400
                        }
                    })
                }
            },
            {
                provide: XpertProjectService,
                useValue: {
                    update: jest.fn().mockResolvedValue(null),
                    getXperts: jest
                        .fn()
                        .mockResolvedValue({ items: [{ id: 'assistant', name: 'Assistant', graph: 'private' }] })
                }
            },
            { provide: getRepositoryToken(XpertTask), useValue: tasks }
        ]
    }).compile()
    return {
        provider: module.get(ProjectConfigurationRuntimeService),
        authorization: module.get(AuthorizationService),
        denied,
        access,
        accessValue,
        content,
        tasks,
        builder,
        editors,
        automations,
        connectors,
        projects: module.get(XpertProjectService)
    }
}
beforeEach(() => {
    jest.spyOn(RequestContext, 'currentUser').mockReturnValue({ id: 'user', tenantId: 'tenant', type: UserType.USER })
    jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
    jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
    jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('organization')
})
afterEach(() => jest.restoreAllMocks())

it('binds the configuration summary to the View grant and projects only display fields', async () => {
    const { provider, content, access, builder } = await fixture()
    const grant = {
        ...context.actor,
        projectId: 'project',
        ownerId: 'owner',
        viewKey: configuration.viewKey,
        readActions: []
    }
    const principal = {
        principalType: 'client_secret' as const,
        id: 'user',
        tenantId: 'tenant',
        requestedOrganizationId: 'organization',
        resourceScope: { kind: 'project' as const, projectId: 'project' }
    }
    jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(principal)
    const input = { ...context, assistantId: undefined }
    await withProjectViewRead(grant, async () => {
        await expect(provider.getOverview(context)).rejects.toThrow()
        await expect(provider.getOverview({ ...input, projectId: 'other' })).rejects.toThrow()
        await expect(provider.getOverview({ ...input, actor: { ...input.actor, userId: 'owner' } })).rejects.toThrow()
        const item = await provider.getOverview(input)
        expect(builder.where).toHaveBeenCalledWith({
            id: 'project',
            ownerId: 'owner',
            tenantId: 'tenant',
            organizationId: 'organization',
            isPublic: true,
            status: 'active'
        })
        expect(item).toMatchObject({
            name: 'Demo [REDACTED]',
            canEdit: false,
            canManage: false,
            isOwner: false,
            isPublic: true,
            status: 'active',
            instruction: '',
            userId: '',
            members: [
                { role: 'owner', name: '' },
                { role: 'member', name: '' }
            ],
            experts: [{ name: 'Assistant [REDACTED]' }],
            skills: [{ name: 'Review [REDACTED]' }],
            automations: [{ name: 'Run Bearer [REDACTED]' }]
        })
        expect(JSON.stringify(item)).not.toContain('private')
        builder.getOne.mockResolvedValueOnce(null)
        await expect(provider.getOverview(input)).rejects.toThrow()
        expect(content.configurationSkills).toHaveBeenCalledTimes(1)
    })
    await expect(provider.getOverview(input)).rejects.toThrow()
    expect(content.readInstructions).not.toHaveBeenCalled()
    expect(content.listSkills).not.toHaveBeenCalled()
    expect(access.assertCanRead).not.toHaveBeenCalled()
})
it('uses the current authorized project, scopes scheduled tasks and strips private Assistant fields', async () => {
    const { provider, access, tasks } = await fixture()
    const result = await provider.getOverview(context)
    expect(access.assertCanUseXpert).toHaveBeenCalledWith('project', 'assistant')
    expect(tasks.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({
            where: { projectId: 'project', tenantId: 'tenant', organizationId: 'organization' },
            select: ['id', 'name', 'prompt', 'monitor', 'schedule', 'options', 'status'],
            take: 20
        })
    )
    expect(result.experts).toEqual([{ id: 'assistant', name: 'Assistant' }])
    expect(result).toMatchObject({ projectId: 'project', canEdit: true, canManage: true })
})
it('rejects missing scope, mismatched identities, machine principals and revoked project access', async () => {
    const { provider, access, accessValue } = await fixture()
    await expect(provider.getOverview({ ...context, projectId: undefined })).rejects.toThrow()
    for (const mismatch of [{ userId: 'other' }, { tenantId: 'other' }, { organizationId: 'other' }]) {
        await expect(provider.getOverview({ ...context, actor: { ...context.actor, ...mismatch } })).rejects.toThrow()
    }
    accessValue.role = 'assistant'
    await expect(provider.getOverview(context)).rejects.toThrow()
    access.assertCanUseXpert.mockRejectedValue(Error('revoked'))
    await expect(provider.updateInstructions(context, 'Changed')).rejects.toThrow('revoked')
})
it.each(['project', 'agent'] as const)(
    'applies a live configuration policy to %s metadata, controls and capability calls',
    async (hostType) => {
        const { provider, authorization, denied, content, editors } = await fixture()
        const scope = hostType === 'project' ? { ...context, assistantId: undefined } : context
        const resolveHost = () =>
            projectHostPermissions(
                {
                    ...scope.actor,
                    hostId: scope.assistantId ?? scope.projectId,
                    hostType,
                    runtimeScope: {
                        projectId: 'project',
                        conversationId: null,
                        dataScopeKey: 'project:project',
                        project: { id: 'project', name: 'Project', status: 'active' },
                        projectAccess: { role: 'owner', canRead: true, canEdit: true, canManage: true, canUse: true },
                        workspaceFiles: { catalog: 'projects', scopeId: 'project', projectId: 'project' }
                    }
                },
                authorization
            )
        const key = configuration.viewKey
        denied.add('project.configuration.update')
        const host = await resolveHost()
        expect(host?.allows?.(key)).toBe(true)
        expect(host?.allows?.(key, 'instructions')).toBe(false)
        await expect(provider.getOverview(scope)).resolves.toMatchObject({
            canEdit: false,
            canManage: false,
            isOwner: false
        })
        await expect(provider.updateInstructions(scope, 'change')).rejects.toThrow()
        await expect(provider.update(scope, { revision: 1, values: {} })).rejects.toThrow()
        await expect(provider.uploadSkill(scope, { buffer: Buffer.from('file') })).rejects.toThrow()
        expect(content.updateInstructions).not.toHaveBeenCalled()
        expect(content.uploadSkills).not.toHaveBeenCalled()
        expect(editors.update).not.toHaveBeenCalled()
        denied.clear()
        expect((await resolveHost())?.allows?.(key, 'instructions')).toBe(true)
        await expect(provider.getOverview(scope)).resolves.toMatchObject({
            canEdit: true,
            canManage: true,
            isOwner: true
        })
        await provider.updateInstructions(scope, 'change')
        denied.add('project.configuration.read')
        expect((await resolveHost())?.allows?.(key)).toBe(false)
        await expect(provider.getOverview(scope)).rejects.toThrow()
        await expect(provider.updateInstructions(scope, 'change')).rejects.toThrow()
        expect(content.readInstructions).toHaveBeenCalledTimes(2)
        expect(content.updateInstructions).toHaveBeenCalledTimes(1)
    }
)

it('rejects a foreign resource or actor before reading configuration fields', async () => {
    const { provider, content, accessValue } = await fixture()
    for (const change of [{ id: 'other' }, { tenantId: 'other' }, { organizationId: 'other' }]) {
        const saved = accessValue.project
        accessValue.project = { ...saved, ...change }
        await expect(provider.getOverview(context)).rejects.toThrow()
        accessValue.project = saved
    }
    jest.spyOn(RequestContext, 'currentUser').mockReturnValue({ id: 'other', tenantId: 'tenant' })
    await expect(provider.getOverview(context)).rejects.toThrow()
    expect(content.readInstructions).not.toHaveBeenCalled()
})

it('retains content write authorization behind the capability', async () => {
    const { provider, content } = await fixture()
    await provider.updateInstructions(context, 'Changed')
    expect(content.updateInstructions).toHaveBeenCalledWith('project', 'Changed')
    content.updateInstructions.mockRejectedValue(Error('editor required'))
    await expect(provider.updateInstructions(context, 'Changed')).rejects.toThrow('editor required')
})

it('distinguishes owner account visibility rights from delegated Assistant access', async () => {
    const { provider } = await fixture()
    const principal = jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
    await expect(provider.getOverview({ ...context, assistantId: undefined })).resolves.toMatchObject({
        isOwner: true,
        canChangeVisibility: true
    })
    principal.mockReturnValue({
        id: 'user',
        tenantId: 'tenant',
        principalType: 'client_secret',
        type: UserType.USER,
        clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
        resourceScope: { kind: 'assistant', xpertId: 'assistant' }
    })
    await expect(provider.getOverview(context)).resolves.toMatchObject({ isOwner: true, canChangeVisibility: false })
})

it('lets an owner close a deprecated public project without reopening it or editing an archive', async () => {
    const { provider, accessValue } = await fixture()
    const account = { ...context, assistantId: undefined }
    accessValue.project.status = 'deprecated'
    accessValue.project.isPublic = true
    await expect(provider.getOverview(account)).resolves.toMatchObject({ isOwner: true, canChangeVisibility: true })
    accessValue.project.isPublic = false
    await expect(provider.getOverview(account)).resolves.toMatchObject({ canChangeVisibility: false })
    accessValue.project.isPublic = true
    accessValue.project.status = 'archived'
    await expect(provider.getOverview(account)).resolves.toMatchObject({ canChangeVisibility: false })
})

it('updates public visibility through the owner-checked Project service', async () => {
    const { provider, projects } = await fixture()
    await provider.updateVisibility(context, { isPublic: true })
    expect(projects.update).toHaveBeenCalledWith('project', { isPublic: true })
    const scopeChange = {
        isPublic: true,
        publicWorkbenchOnly: true,
        publicConversationHistory: true,
        expectedPublicConversationHistory: false,
        expectedIsPublic: true,
        expectedPublicWorkbenchOnly: false
    }
    await provider.updateVisibility(context, scopeChange)
    expect(projects.update).toHaveBeenLastCalledWith('project', scopeChange)
})
it('renders member and archived access as read only', async () => {
    const { provider, accessValue } = await fixture()
    accessValue.role = 'member'
    expect(await provider.getOverview(context)).toMatchObject({
        canEdit: false,
        canManage: false,
        isOwner: false
    })
    accessValue.role = 'owner'
    accessValue.project.status = 'archived'
    expect(await provider.getOverview(context)).toMatchObject({
        canEdit: false,
        canManage: false,
        isOwner: false
    })
})

it('resolves scope anew on every operation and never shares project scope between calls', async () => {
    const { provider, access, accessValue, editors, automations, connectors } = await fixture()
    await provider.get(context)
    const second = { ...context, projectId: 'second', assistantId: undefined }
    access.assertCanRead.mockResolvedValueOnce({
        ...accessValue,
        project: { ...accessValue.project, id: second.projectId }
    })
    await provider.get(second)
    expect(editors.get.mock.calls.map(([projectId]) => projectId)).toEqual(['project', 'second'])
    access.assertCanUseXpert.mockRejectedValue(Error('revoked'))
    await expect(provider.get(context)).rejects.toThrow('revoked')
    await expect(provider.listAutomations(context, { page: 1, search: '' })).rejects.toThrow('revoked')
    await expect(provider.listConnectors(context)).rejects.toThrow('revoked')
    expect(editors.get).toHaveBeenCalledTimes(2)
    expect(automations.listAutomations).not.toHaveBeenCalled()
    expect(connectors.listConnectors).not.toHaveBeenCalled()
})
it('authorizes and bounds binary skill uploads on the host', async () => {
    const { provider, content, access } = await fixture()
    const file = { buffer: Buffer.from('archive'), originalname: 'skill.zip' }
    await provider.uploadSkill(context, file)
    expect(content.uploadSkills).toHaveBeenCalledWith('project', file)
    await expect(provider.uploadSkill(context, { buffer: Buffer.alloc(25 * 1024 * 1024 + 1) })).rejects.toThrow()
    access.assertCanUseXpert.mockRejectedValue(Error('revoked'))
    await expect(provider.uploadSkill(context, file)).rejects.toThrow('revoked')
    expect(content.uploadSkills).toHaveBeenCalledTimes(1)
})

it('supports a trusted execution scope without a View and denies an unrestored execution identity', async () => {
    const { provider, access, editors } = await fixture()
    const scope = { actor: context.actor, projectId: 'project' }
    await provider.get(scope)
    expect(access.assertCanRead).toHaveBeenCalledWith('project')
    expect(editors.get).toHaveBeenCalledWith('project')
    jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(undefined)
    await expect(provider.get(scope)).rejects.toThrow()
    expect(editors.get).toHaveBeenCalledTimes(1)
})
it('preserves revision conflicts for direct configuration updates', async () => {
    const { provider, editors } = await fixture()
    const input = { revision: 3, values: { duration: 7200 } }
    editors.update.mockRejectedValue(Error('configuration revision conflict'))
    await expect(provider.update(context, input)).rejects.toThrow('configuration revision conflict')
    expect(editors.update).toHaveBeenCalledWith('project', input)
})

it('retains skill installation permission checks for runtime uploads', async () => {
    const { provider, content } = await fixture()
    const file = { buffer: Buffer.from('archive') }
    content.uploadSkills.mockRejectedValue(Error('editor required'))
    await expect(provider.uploadSkill(context, file)).rejects.toThrow('editor required')
    expect(content.uploadSkills).toHaveBeenCalledWith('project', file)
})

it('allows an authorized Assistant to read non-secret effective settings without management access', async () => {
    const { provider, accessValue, access, editors } = await fixture()
    accessValue.role = 'assistant'
    await expect(provider.getRuntimeConfiguration(context)).resolves.toEqual({
        projectType: { applicationKey: 'coding', projectTypeKey: 'coding' },
        revision: 3,
        effectiveValues: { deliveryMode: 'local' }
    })
    await expect(provider.get(context)).rejects.toThrow()
    await expect(provider.update(context, { revision: 3, values: {} })).rejects.toThrow()
    await expect(provider.getRuntimeConfiguration({ ...context, assistantId: undefined })).rejects.toThrow()
    await expect(
        provider.getRuntimeConfiguration({ ...context, actor: { ...context.actor, tenantId: 'other' } })
    ).rejects.toThrow()
    access.assertCanUseXpert.mockRejectedValueOnce(Error('revoked'))
    await expect(provider.getRuntimeConfiguration(context)).rejects.toThrow('revoked')
    expect(editors.update).not.toHaveBeenCalled()
})

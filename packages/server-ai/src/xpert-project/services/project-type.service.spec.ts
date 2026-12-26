import { ForbiddenException, NotFoundException } from '@nestjs/common'
import { DiscoveryService, Reflector } from '@nestjs/core'
import { QueryBus } from '@nestjs/cqrs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RequestContext, ProjectTypeProviderRegistry, type IProjectTypeProvider } from '@xpert-ai/plugin-sdk'
import { type LoadedPluginRecord } from '@xpert-ai/server-core'
import { projectTaskConfigurationSchema, RolesEnum, type I18nText, type IXpert, type IUser } from '@xpert-ai/contracts'
import type { Repository } from 'typeorm'
import { PluginApplicationInstallation } from '../../plugin-resource/plugin-application-installation.entity'
import { PublishedXpertAccessService } from '../../xpert/published-access/index'
import { XpertProject } from '../entities/project.entity'
import { XpertProjectAccessService } from './project-access.service'
import { XpertProjectTypeService } from './project-type.service'
import * as nodeEntry from '../pipeline/queries/pipeline-entry-focus'
import { projectApplicationDefinitions } from './project-type-metadata'
import { writeProjectAppFixture } from '../../agent-plugin/projects/project-app-fixture'
import { parseProjectApp } from '../../agent-plugin/projects/project-app-parser'
import { ListAgentPluginProjectTypesQuery } from '../../agent-plugin/projects/queries/index'
import { ListAgentPluginProjectTypesHandler } from '../../agent-plugin/projects/queries/handlers/list-project-types.handler'
import { AgentPluginInstallationsService } from '../../agent-plugin/installations/agent-plugin-installations.service'
import { ProjectPipelineBindingEntity, ProjectPipelineDefinitionEntity } from '../pipeline/persistence/pipeline.entity'

const ref = { applicationKey: '@example/automotive:cases', projectTypeKey: 'case' }
const desired = { name: 'Automotive Case', status: 'active' as const }
const definition = {
    type: 'app',
    name: 'cases',
    projectTypes: [
        {
            key: 'case',
            title: 'Automotive Case',
            binding: { kind: 'entity', providerKey: 'automotive-case' },
            taskConcurrency: { maxConcurrentTasks: 4 }
        }
    ]
}
const xpert = { id: 'assistant', organizationId: 'org', slug: 'automotive' } as IXpert

function fixture(queryBus?: QueryBus, title: I18nText = definition.projectTypes[0].title) {
    const app = { ...definition, projectTypes: [{ ...definition.projectTypes[0], title }] }
    const registry = new ProjectTypeProviderRegistry({} as DiscoveryService, new Reflector())
    const provider: IProjectTypeProvider = {
        resolve: jest.fn(async () => ({ ...desired, viewKey: 'automotive__cases', selectionId: 'case' })),
        createEntry: jest.fn(async () => ({ viewKey: 'automotive__cases' }))
    }
    registry.register('automotive-case', provider, {
        kind: 'plugin',
        pluginName: '@example/automotive',
        scopeKey: 'org'
    })
    const plugins = [
        {
            packageName: '@example/automotive',
            scopeKey: 'org',
            instance: { meta: { targetAppMeta: { xpert: { marketplace: { contents: [app] } } } } }
        }
    ] as LoadedPluginRecord[]
    const installations = Object.assign({} as Repository<PluginApplicationInstallation>, {
        findOneBy: jest.fn().mockResolvedValue(null)
    })
    const pipelineBindings = Object.assign({} as Repository<ProjectPipelineBindingEntity>, {
        findOneBy: jest.fn().mockResolvedValue(null)
    })
    const pipelineDefinitions = Object.assign({} as Repository<ProjectPipelineDefinitionEntity>, {
        findOneBy: jest.fn().mockResolvedValue(null)
    })
    const access = Object.assign({} as XpertProjectAccessService, {
        assertCanRead: jest.fn(),
        assertCanUseXpert: jest.fn()
    })
    const xperts = Object.assign({} as PublishedXpertAccessService, {
        getAccessiblePublishedXpert: jest.fn().mockResolvedValue(xpert)
    })
    const service = new XpertProjectTypeService(
        registry,
        installations,
        access,
        xperts,
        plugins,
        queryBus,
        pipelineBindings,
        pipelineDefinitions
    )
    return {
        service,
        registry,
        provider,
        plugins,
        access,
        xperts,
        installations,
        pipelineBindings,
        pipelineDefinitions
    }
}

describe('project creation from the installed application', () => {
    afterEach(() => jest.restoreAllMocks())

    function suite(queryBus?: QueryBus) {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        const f = fixture(queryBus)
        const pluginName = '@example/automotive'
        const roles = ['manage', 'report']
        const app = {
            ...definition,
            projectTypes: [{ key: 'case', title: 'Case', binding: { kind: 'project' } }],
            appConfig: {
                scope: 'organization',
                workspace: { name: 'Example', mode: 'dedicated' },
                assistantTemplateKey: 'main',
                assistantSuite: {
                    version: '1',
                    coordinatorAgentKey: 'main',
                    roles: [],
                    standaloneAssistants: roles.map((key) => ({ key, templateKey: key, primaryAgentKey: key }))
                }
            }
        }
        Object.assign(f.plugins[0].instance.meta, { targetAppMeta: { xpert: { marketplace: { contents: [app] } } } })
        const refs = { 'role:manage': 'manage', 'role:report': 'report', 'role:obsolete': 'extra' }
        const installation = { xpertId: 'main', workspaceId: 'workspace', resourceRefs: refs }
        f.installations.findOneBy.mockResolvedValue(installation)
        const load = (id: string) => ({
            id,
            name: id,
            tenantId: 'tenant',
            organizationId: 'org',
            workspaceId: 'workspace',
            publishAt: new Date(),
            latest: true,
            options: { workspaceScope: { projectType: ref }, templateSource: { pluginName, templateKey: id } }
        })
        const read = f.xperts.getAccessiblePublishedXpert
        read.mockImplementation(async (id: string) => load(id))
        return { ...f, read, load, refs, app, installation }
    }

    it('offers team selection only for the entry type without exposing installation details', async () => {
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        const { service, app: application } = suite()
        application.projectTypes.push({ key: 'other', title: 'Other', binding: { kind: 'project' } })
        const { items } = await service.list('main')
        expect(items.find((item) => item.projectTypeKey === 'other')).not.toHaveProperty('creation')
        const app = items.find((item) => item.applicationKey === ref.applicationKey)
        expect(app).toMatchObject({ ...ref, creation: 'application' })
        expect(app).not.toHaveProperty('pluginName')
        expect(items.find((item) => item.applicationKey === 'platform')).not.toHaveProperty('creation')
    })

    it.each(['main', 'manage'])(
        'resolves the same complete suite from %s without leaking other resources',
        async (id) => {
            const { service, installations, read } = suite()
            await expect(service.applicationAssistants(id)).resolves.toEqual({
                projectType: ref,
                assistants: ['main', 'manage', 'report'].map((id) => ({ id, name: id }))
            })
            expect(installations.findOneBy).toHaveBeenCalledWith({
                tenantId: 'tenant',
                organizationId: 'org',
                declaredScope: 'organization',
                scopeKey: 'org',
                pluginName: '@example/automotive',
                appName: 'cases',
                status: 'ready'
            })
            expect(read).toHaveBeenCalledTimes(3)
        }
    )

    it('offers only accessible appointees of this installation, including empty roles and unappointed assistants', async () => {
        const queryBus = Object.assign({} as QueryBus, {
            execute: jest.fn(async (query) =>
                query instanceof ListAgentPluginProjectTypesQuery
                    ? []
                    : [
                          { installationId: 'here', roleKey: 'recruit', xpertId: 'manage' },
                          { installationId: 'here', roleKey: 'recruit', xpertId: 'manage' },
                          { installationId: 'elsewhere', roleKey: 'recruit', xpertId: 'main' },
                          { installationId: 'here', roleKey: 'audit', xpertId: 'report' }
                      ]
            )
        })
        const { service, app, installation, read, load } = suite(queryBus)
        Object.assign(installation, { id: 'here' })
        Object.assign(app, {
            appRoles: [
                { key: 'recruit', title: 'Recruit' },
                { key: 'audit', title: 'Audit' }
            ]
        })
        read.mockImplementation(async (id: string) => {
            if (id === 'report') throw new ForbiddenException()
            return load(id)
        })
        await expect(service.applicationAssistants('manage', 'preview')).resolves.toEqual({
            projectType: ref,
            assistants: ['main', 'manage'].map((id) => ({ id, name: id, requires: [] })),
            roles: [
                { key: 'recruit', title: 'Recruit', xpertIds: ['manage'] },
                { key: 'audit', title: 'Audit', xpertIds: [] }
            ]
        })
        await expect(service.applicationAssistants('manage', ['manage', 'report'])).rejects.toMatchObject({
            status: 403
        })
        await expect(service.applicationAssistants('manage', ['manage', 'manage'])).resolves.toMatchObject({
            installationId: 'here',
            assistants: [{ id: 'manage', name: 'manage' }]
        })
        await expect(service.forCreate(ref, ['manage'], 'here')).resolves.toMatchObject({
            applicationInstallationId: 'here'
        })
        await expect(service.forCreate(ref, ['manage'], 'old')).rejects.toMatchObject({ status: 409 })
        for (const selection of [[], ['main'], ['manage', 'foreign']]) {
            await expect(service.applicationAssistants('manage', selection)).rejects.toMatchObject({ status: 409 })
        }
    })

    it('previews only dependencies visible within this installation and surfaces unexpected errors', async () => {
        const { service, read, load } = suite()
        const edges = ['manage', 'report', 'outside']
        read.mockImplementation(async (id: string) => {
            if (id === 'report') throw new NotFoundException()
            if (id !== 'main') return load(id)
            return {
                ...load(id),
                graph: {
                    nodes: edges.map((key) => ({ type: 'xpert', key })),
                    connections: edges.map((to) => ({ type: 'xpert', from: 'agent/output', to: to + '/input' }))
                }
            }
        })
        await expect(service.applicationAssistants('main', 'preview')).resolves.toEqual({
            projectType: ref,
            roles: [],
            assistants: [
                { id: 'main', name: 'main', requires: ['manage'] },
                { id: 'manage', name: 'manage', requires: [] }
            ]
        })
        read.mockImplementation(async (id: string) => {
            if (id === 'report') throw new Error('unavailable storage')
            return load(id)
        })
        await expect(service.applicationAssistants('main', 'preview')).rejects.toThrow('unavailable storage')
    })

    it('rejects foreign entries, absent installations, missing and duplicate bindings', async () => {
        const { service, installations, refs } = suite()
        await expect(service.applicationAssistants('extra')).rejects.toMatchObject({ status: 409 })
        installations.findOneBy.mockResolvedValueOnce(null)
        await expect(service.applicationAssistants('main')).rejects.toMatchObject({ status: 409 })
        for (const id of ['', 'main']) {
            refs['role:report'] = id
            await expect(service.applicationAssistants('main')).rejects.toMatchObject({ status: 409 })
        }
    })

    it('rejects revoked access, unpublished, substituted and foreign assistants without partial results', async () => {
        const { service, read, load } = suite()
        const denied = new Error('denied')
        read.mockImplementation(async (id: string) => {
            if (id === 'report') throw denied
            return load(id)
        })
        await expect(service.applicationAssistants('main')).rejects.toBe(denied)
        for (const changes of [
            { publishAt: null },
            { organizationId: 'another' },
            { options: load('other').options }
        ]) {
            read.mockImplementation(async (id: string) => ({ ...load(id), ...(id === 'report' ? changes : {}) }))
            await expect(service.applicationAssistants('main')).rejects.toMatchObject({ status: 409 })
        }
    })

    it('isolates personal and organization installations and stamps multi-assistant provenance', async () => {
        const { service, installations, plugins, read, load } = suite()
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('human')
        const contents = (
            plugins[0].instance?.meta?.targetAppMeta as {
                xpert: { marketplace: { contents: { appConfig: { scope: unknown } }[] } }
            }
        ).xpert.marketplace.contents
        contents[0].appConfig.scope = ['organization', 'personal']
        const orgInstallation = {
            id: 'org-install',
            declaredScope: 'organization',
            xpertId: 'main',
            workspaceId: 'workspace',
            resourceRefs: { 'role:manage': 'manage', 'role:report': 'report' }
        }
        const personalInstallation = {
            id: 'personal-install',
            declaredScope: 'personal',
            ownerUserId: 'human',
            xpertId: 'p-main',
            workspaceId: 'personal-workspace',
            resourceRefs: { 'role:manage': 'p-manage', 'role:report': 'p-report' }
        }
        installations.findOneBy.mockImplementation(async (where: unknown) => {
            if (where && typeof where === 'object' && 'declaredScope' in where) {
                return where.declaredScope === 'personal' ? personalInstallation : orgInstallation
            }
            return null
        })
        read.mockImplementation(async (id: string) => ({
            ...load(id.startsWith('p-') ? id.slice(2) : id),
            id,
            name: id,
            workspaceId: id.startsWith('p-') ? 'personal-workspace' : 'workspace'
        }))
        await expect(service.applicationAssistants('p-manage')).resolves.toEqual({
            installationId: 'personal-install',
            projectType: ref,
            assistants: ['p-main', 'p-manage', 'p-report'].map((id) => ({ id, name: id }))
        })
        await expect(service.applicationAssistants('manage')).resolves.toEqual({
            installationId: 'org-install',
            projectType: ref,
            assistants: ['main', 'manage', 'report'].map((id) => ({ id, name: id }))
        })
        await expect(service.forCreate(ref, ['p-main', 'p-manage', 'p-report'])).resolves.toMatchObject({
            applicationInstallationId: 'personal-install'
        })
        await expect(service.forCreate(ref, ['main', 'manage', 'report'])).resolves.toMatchObject({
            applicationInstallationId: 'org-install'
        })
        await expect(service.forCreate(ref, ['main', 'p-manage'])).resolves.toMatchObject({
            applicationInstallationId: null
        })
        personalInstallation.ownerUserId = 'someone-else'
        await expect(service.applicationAssistants('p-main')).rejects.toMatchObject({ status: 409 })
    })
})

describe('application Project types', () => {
    it.each(['create', 'ensure', 'conversation'] as const)(
        'resolves App provenance with exact Assistant and personal scope during %s',
        async (entry) => {
            const ref = { applicationKey: 'agent-plugin/example:production', projectTypeKey: 'production' }
            const queryBus = Object.assign({} as QueryBus, {
                execute: jest.fn(async () => [
                    {
                        ...ref,
                        title: 'Production',
                        applicationTitle: 'Example',
                        binding: { kind: 'project' },
                        pluginName: 'agent-plugin/example',
                        appName: 'example'
                    }
                ])
            })
            const f = fixture(queryBus)
            jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
            jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
            jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('human')
            try {
                if (entry === 'create') await f.service.forCreate(ref, xpert.id)
                else if (entry === 'ensure') await f.service.forEnsure(null, ref, xpert, 'project', desired)
                else
                    await f.service.forConversation(ref, xpert, {
                        projectId: 'project',
                        conversationId: 'conversation',
                        workspaceId: 'workspace',
                        name: 'Example',
                        transaction: { save: async <T extends object>(entity: T): Promise<T> => entity }
                    })
                const base = {
                    tenantId: 'tenant',
                    organizationId: 'org',
                    pluginName: 'agent-plugin/example',
                    appName: 'example',
                    status: 'ready',
                    xpertId: 'assistant'
                }
                expect(f.installations.findOneBy).toHaveBeenCalledWith([
                    { ...base, declaredScope: 'organization' },
                    { ...base, declaredScope: 'personal', ownerUserId: 'human' }
                ])
            } finally {
                jest.restoreAllMocks()
            }
        }
    )
    it('resolves an installed file application and stops resolving it when the scoped catalog removes it', async () => {
        const root = await mkdtemp(join(tmpdir(), 'project-type-app-'))
        try {
            await writeProjectAppFixture(root)
            const app = await parseProjectApp(root, 'app/project.json')
            const installations = Object.assign({} as AgentPluginInstallationsService, {
                installedCatalog: jest.fn().mockResolvedValue([
                    {
                        binding: { enabled: true },
                        pkg: {
                            descriptor: {
                                name: 'example',
                                appConfig: { assistantTemplateKey: 'assistant' },
                                projectApps: [app],
                                extension: {
                                    version: 3,
                                    projectTypes: [{ key: 'research', title: 'Research', binding: { kind: 'project' } }]
                                }
                            }
                        }
                    }
                ])
            })
            const handler = new ListAgentPluginProjectTypesHandler(installations)
            const queryBus = Object.assign({} as QueryBus, {
                execute: jest.fn(() => handler.execute())
            })
            const { service } = fixture(queryBus)
            const ref = { applicationKey: 'agent-plugin/example:production', projectTypeKey: 'production' }
            await expect(service.resolve(ref)).resolves.toMatchObject({
                ...ref,
                pluginName: 'agent-plugin/example',
                appName: 'example',
                binding: { kind: 'project' },
                available: true
            })
            await expect(service.forCreate(ref)).resolves.toMatchObject(ref)
            const standalone = { applicationKey: 'agent-plugin/example', projectTypeKey: 'research' }
            await expect(service.forCreate(standalone)).resolves.toMatchObject({
                ...standalone,
                projectTypeSnapshot: { title: 'Research', binding: { kind: 'project' } }
            })
            await expect(service.entry(standalone, {})).resolves.toEqual({ kind: 'project', projectType: standalone })
            expect(queryBus.execute).toHaveBeenCalledWith(new ListAgentPluginProjectTypesQuery())
            installations.installedCatalog.mockResolvedValue([])
            await expect(service.resolve(ref)).rejects.toThrow()
            await expect(service.forCreate(standalone)).rejects.toThrow()
        } finally {
            await rm(root, { recursive: true, force: true })
        }
    })
    it('exposes built-in configuration without changing the ordinary duration default', async () => {
        const { service } = fixture()
        for (const projectTypeKey of ['general', 'space']) {
            expect((await service.resolve({ applicationKey: 'platform', projectTypeKey })).configuration).toEqual({
                schema: projectTaskConfigurationSchema()
            })
        }
    })
    it('retains and validates custom configuration declarations at plugin registration', () => {
        const configuration = { schema: projectTaskConfigurationSchema(7200) }
        const declaration = { ...definition, projectTypes: [{ ...definition.projectTypes[0], configuration }] }
        expect(
            projectApplicationDefinitions({ xpert: { marketplace: { contents: [declaration] } } })[0].projectTypes[0]
                .configuration
        ).toEqual(configuration)
        expect(() =>
            projectApplicationDefinitions({
                xpert: {
                    marketplace: {
                        contents: [
                            {
                                ...declaration,
                                projectTypes: [
                                    {
                                        ...declaration.projectTypes[0],
                                        configuration: { schema: { type: 'array' } }
                                    }
                                ]
                            }
                        ]
                    }
                }
            })
        ).toThrow()
    })
    it('preserves plugin translations in the public Project type catalog and display snapshot', async () => {
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        const title = { en_US: 'Automotive Case', zh_Hans: '汽车案例', zh_Hant: '汽車案例' }
        const { service } = fixture(undefined, title)
        const { items } = await service.list()
        expect(items.find((item) => item.projectTypeKey === ref.projectTypeKey)?.title).toEqual(title)
        expect(items.find((item) => item.projectTypeKey === ref.projectTypeKey)).not.toHaveProperty('creation')
        expect((await service.classification(ref)).projectTypeSnapshot?.title).toEqual(title)
    })
    it.each([
        { title: ' Single language ', expected: 'Single language' },
        { title: '  ', expected: 'case' },
        { title: { en_US: '', zh_Hans: ' ' }, expected: 'case' }
    ])('retains the fallback for plugin title $title', async ({ title, expected }) => {
        expect((await fixture(undefined, title).service.resolve(ref)).title).toBe(expected)
    })
    it('publishes business capacity in the type catalog without configuring an Agent', async () => {
        expect((await fixture().service.catalog()).find((type) => type.projectTypeKey === 'case')).toMatchObject({
            taskConcurrency: { maxConcurrentTasks: 4 }
        })
    })
    beforeEach(() => {
        jest.restoreAllMocks()
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({ id: 'owner', tenantId: 'tenant' } as IUser)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        jest.spyOn(RequestContext, 'getScope').mockReturnValue(undefined)
    })

    it('rejects an unregistered Assistant type without redirecting to the application primary', async () => {
        const f = fixture()
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        const retired = { ...ref, projectTypeKey: 'retired' }
        f.xperts.getAccessiblePublishedXpert.mockResolvedValue({
            ...xpert,
            options: { workspaceScope: { mode: 'project-required', projectType: retired } }
        })
        jest.spyOn(f.service, 'catalog').mockResolvedValue([
            {
                applicationKey: ref.applicationKey,
                projectTypeKey: 'main',
                applicationTitle: 'Cases',
                title: 'App',
                binding: { kind: 'project' },
                available: true,
                setupDirectory: {
                    scenarios: [],
                    entrypoints: [{ assistant: { primary: true }, projectTypeKey: 'main', sopKeys: ['one@1'] }]
                }
            }
        ])
        await expect(f.service.list(xpert.id)).rejects.toThrow(NotFoundException)
        await expect(f.service.resolve(retired)).rejects.toThrow(NotFoundException)
        await expect(f.service.forCreate(retired)).rejects.toThrow(NotFoundException)
    })

    it('limits application users to types declared by their authorized published assistants', async () => {
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({
            id: 'owner',
            tenantId: 'tenant',
            role: { name: RolesEnum.APP_USER }
        } as IUser)
        const f = fixture()
        f.xperts.getAccessiblePublishedXpert.mockResolvedValue({
            ...xpert,
            options: { workspaceScope: { mode: 'project-required', projectType: ref } }
        })
        expect((await f.service.list('assistant')).items.map((type) => type.applicationKey)).toEqual([
            ref.applicationKey
        ])
        f.xperts.getAccessiblePublishedXpert.mockResolvedValue(xpert)
        expect((await f.service.list('assistant')).items).toEqual([])
    })

    it('hands a bound Case off without reading the destination under the source Assistant credential', async () => {
        const f = fixture()
        f.access.assertCanRead.mockResolvedValue({ project: { ...ref, id: 'project' } })
        jest.mocked(f.provider.resolve).mockResolvedValue({
            ...desired,
            xpertId: 'owner',
            viewKey: 'automotive__cases'
        })
        await expect(f.service.entryForProject('project', { xpertId: 'engineer' }, 'engineer')).resolves.toEqual({
            kind: 'other-assistant'
        })
        expect(f.xperts.getAccessiblePublishedXpert).not.toHaveBeenCalled()
    })

    it('resolves a Workbench destination using persisted Project classification and live access', async () => {
        const f = fixture()
        f.access.assertCanRead.mockResolvedValue({ project: { ...ref, id: 'project' } })
        await expect(f.service.entryForProject('project', { xpertId: 'assistant' })).resolves.toMatchObject({
            kind: 'assistant',
            projectId: 'project',
            xpertId: 'assistant',
            viewKey: 'automotive__cases',
            selectionId: 'case'
        })
        expect(f.access.assertCanUseXpert).toHaveBeenCalledWith('project', 'assistant')
        jest.mocked(f.provider.resolve).mockClear()
        f.access.assertCanRead.mockRejectedValue(Error('revoked'))
        await expect(f.service.entryForProject('project')).rejects.toThrow('revoked')
        expect(f.provider.resolve).not.toHaveBeenCalled()
    })

    it('authorizes the Project and canonical Assistant before resolving an opt-in node entry', async () => {
        const f = fixture()
        f.access.assertCanRead.mockResolvedValue({ project: { ...ref, id: 'project' } })
        jest.mocked(f.provider.resolve).mockResolvedValue({
            ...desired,
            viewKey: 'automotive__cases',
            xpertId: 'assistant'
        })
        const focus = {
            instanceId: 'instance',
            ownerRef: 'neutral.pipeline@1',
            sourceKey: 'case',
            node: {
                key: 'step',
                nodeKey: 'step',
                expansionKey: 'item',
                title: 'Step',
                kind: 'work' as const,
                laneKey: 'work',
                stageKey: 'work',
                taskKeys: [],
                evidence: [],
                state: {
                    lifecycle: 'active' as const,
                    readiness: 'ready' as const,
                    applicability: 'selected' as const,
                    freshness: 'current' as const,
                    runtime: 'none' as const
                }
            }
        }
        const resolve = jest.spyOn(nodeEntry, 'pipelineEntryFocus').mockResolvedValue(focus)
        f.provider.resolveNodeEntry = jest.fn(async () => ({
            viewKey: 'automotive__case',
            selectionId: 'case',
            parameters: { tab: 'validation' }
        }))
        await expect(f.service.entry(ref, { projectId: 'project', pipelineNodeId: 'node' })).resolves.toMatchObject({
            kind: 'assistant',
            xpertId: 'assistant',
            projectId: 'project',
            viewKey: 'automotive__case',
            parameters: { tab: 'validation' }
        })
        expect(resolve).toHaveBeenCalledWith(
            undefined,
            { projectId: 'project', actor: { tenantId: 'tenant', organizationId: 'org', userId: 'owner' } },
            'node'
        )
        expect(f.provider.resolveNodeEntry).toHaveBeenCalledWith(
            expect.objectContaining({ purpose: 'open' }),
            'project',
            focus
        )
        resolve.mockClear()
        f.access.assertCanRead.mockRejectedValue(new Error('Access revoked'))
        await expect(f.service.entry(ref, { projectId: 'project', pipelineNodeId: 'node' })).rejects.toThrow(
            'Access revoked'
        )
        expect(resolve).not.toHaveBeenCalled()
    })
    it('creates ordinary Projects with an explicit built-in type', async () => {
        await expect(fixture().service.forCreate()).resolves.toMatchObject({
            applicationKey: 'platform',
            projectTypeKey: 'general'
        })
    })
    it('requires the business creation workflow for entity types', async () => {
        await expect(fixture().service.forCreate(ref)).rejects.toThrow()
    })
    it('requires an explicit first-send hook; never falls back for entity types', async () => {
        const { service } = fixture()
        await expect(
            service.forConversation(ref, xpert, {
                projectId: 'project',
                conversationId: 'conversation',
                workspaceId: 'workspace',
                name: 'Bid',
                transaction: { save: async <T extends object>(entity: T): Promise<T> => entity }
            })
        ).rejects.toThrow()
    })
    it('passes host identity and the transaction to an opted-in business provider', async () => {
        const { service, provider } = fixture()
        provider.createForConversation = jest.fn(async () => ({ ...desired, viewKey: 'cases', xpertId: xpert.id }))
        const input = {
            projectId: 'project',
            conversationId: 'conversation',
            workspaceId: 'workspace',
            name: 'Bid',
            transaction: { save: async <T extends object>(entity: T): Promise<T> => entity }
        }
        await expect(service.forConversation(ref, xpert, input)).resolves.toMatchObject({
            classification: ref,
            name: desired.name
        })
        expect(provider.createForConversation).toHaveBeenCalledWith(
            expect.objectContaining({
                ...ref,
                tenantId: 'tenant',
                organizationId: 'org',
                userId: 'owner',
                xpertId: 'assistant',
                purpose: 'create'
            }),
            input
        )
        provider.createForConversation = jest.fn(async () => ({ ...desired, viewKey: 'cases', xpertId: 'other' }))
        await expect(service.forConversation(ref, xpert, input)).rejects.toThrow()
    })
    it('accepts a platform Project receipt and rejects a business id used as its target', async () => {
        const { service, provider } = fixture()
        const input = {
            projectId: 'platform-project',
            conversationId: 'conversation',
            workspaceId: 'workspace',
            name: 'Bid',
            transaction: { save: async <T extends object>(entity: T): Promise<T> => entity }
        }
        const card = {
            resource: { namespace: 'platform', type: 'project', id: input.projectId },
            title: 'Bid',
            open: {
                target: 'assistant.project' as const,
                projectId: input.projectId,
                viewKey: 'platform.project-tasks__timeline'
            }
        }
        provider.createForConversation = jest.fn(async () => ({ ...desired, viewKey: 'cases', resourceCards: [card] }))
        await expect(service.forConversation(ref, xpert, input)).resolves.toMatchObject({ resourceCards: [card] })
        provider.createForConversation = jest.fn(async () => ({
            ...desired,
            viewKey: 'cases',
            resourceCards: [{ ...card, open: { ...card.open, projectId: 'business-id' } }]
        }))
        await expect(service.forConversation(ref, xpert, input)).rejects.toThrow()
    })

    it('propagates provider failures to roll back first-send creation', async () => {
        const { service, provider } = fixture()
        provider.createForConversation = jest.fn(async () => {
            throw new Error('business write failed')
        })
        await expect(
            service.forConversation(ref, xpert, {
                projectId: 'project',
                conversationId: 'conversation',
                workspaceId: 'workspace',
                name: 'Bid',
                transaction: { save: async <T extends object>(entity: T): Promise<T> => entity }
            })
        ).rejects.toThrow('business write failed')
    })
    it('uses loader provenance and the persisted business link before claiming a Project', async () => {
        const { service, provider } = fixture()
        await expect(service.forEnsure(null, ref, xpert, 'project', desired)).resolves.toMatchObject(ref)
        expect(provider.resolve).toHaveBeenCalledWith(
            expect.objectContaining({
                tenantId: 'tenant',
                organizationId: 'org',
                userId: 'owner',
                purpose: 'provision'
            }),
            'project'
        )
    })
    it('rejects a missing business link and forged desired state', async () => {
        const { service, provider } = fixture()
        await expect(
            service.forEnsure(null, ref, xpert, 'project', { ...desired, status: 'archived' })
        ).rejects.toThrow()
        jest.spyOn(provider, 'resolve').mockRejectedValue(new Error('No persisted Case link'))
        await expect(service.forEnsure(null, ref, xpert, 'project', desired)).rejects.toThrow('No persisted Case link')
    })
    it.each([
        { applicationKey: 'platform', projectTypeKey: 'general' },
        { applicationKey: '@example/other:cases', projectTypeKey: 'case' },
        { applicationKey: ref.applicationKey, projectTypeKey: 'other' },
        { applicationKey: null, projectTypeKey: null }
    ])('never silently adopts or reclassifies an existing Project: %j', async (classification) => {
        await expect(
            fixture().service.forEnsure({ ...classification } as XpertProject, ref, xpert, 'project', desired)
        ).rejects.toThrow()
    })
    it('keeps retry identity and installation provenance unchanged', async () => {
        await expect(
            fixture().service.forEnsure(
                { ...ref, applicationInstallationId: 'original' } as XpertProject,
                ref,
                xpert,
                'project',
                desired
            )
        ).resolves.toEqual({})
    })
    it('blocks legacy callers from synchronizing classified Projects', async () => {
        await expect(
            fixture().service.forEnsure({ ...ref } as XpertProject, undefined, xpert, 'project', desired)
        ).rejects.toThrow()
        await expect(fixture().service.forEnsure(null, undefined, xpert, 'project', desired)).resolves.toEqual({})
    })
    it('preserves a chat-created generic Project when a legacy client adds Assistant bindings', async () => {
        const project = { applicationKey: 'platform', projectTypeKey: 'general' } as XpertProject
        await expect(fixture().service.forEnsure(project, undefined, xpert, 'project', desired)).resolves.toEqual({})
        expect(project).toMatchObject({ applicationKey: 'platform', projectTypeKey: 'general' })
    })
    it('does not treat another platform type as the generic compatibility case', async () => {
        await expect(
            fixture().service.forEnsure(
                { applicationKey: 'platform', projectTypeKey: 'other' } as XpertProject,
                undefined,
                xpert,
                'project',
                desired
            )
        ).rejects.toThrow()
    })
    it('does not allow another plugin provider to impersonate the type owner', async () => {
        const { service, registry, provider } = fixture()
        registry.unregister('automotive-case', { kind: 'plugin', pluginName: '@example/automotive', scopeKey: 'org' })
        registry.register('automotive-case', provider, {
            kind: 'plugin',
            pluginName: '@example/other',
            scopeKey: 'org'
        })
        await expect(service.forEnsure(null, ref, xpert, 'project', desired)).rejects.toThrow()
    })
    it('does not expose another organization plugin', async () => {
        const { service, plugins } = fixture()
        plugins[0].scopeKey = 'another-org'
        await expect(service.resolve(ref)).rejects.toThrow()
    })
    it('allows an archived entity purge only through its live business binding, preserving the generic API restriction', async () => {
        const f = fixture()
        const project = Object.assign(new XpertProject(), {
            ...ref,
            id: 'project',
            name: desired.name,
            status: 'archived'
        })
        jest.mocked(f.provider.resolve).mockResolvedValue({
            ...desired,
            status: 'archived',
            xpertId: xpert.id,
            viewKey: 'automotive__cases',
            selectionId: 'case'
        })
        await expect(f.service.assertProvisionedPurge(project, xpert.id)).resolves.toBeUndefined()
        expect(f.provider.resolve).toHaveBeenCalledWith(
            expect.objectContaining({
                tenantId: 'tenant',
                organizationId: 'org',
                xpertId: xpert.id,
                purpose: 'provision',
                ...ref
            }),
            'project'
        )
        await expect(f.service.assertPlatformLifecycle(project)).rejects.toThrow()
        jest.mocked(f.provider.resolve).mockResolvedValue({
            ...desired,
            xpertId: xpert.id,
            viewKey: 'automotive__cases',
            selectionId: 'case'
        })
        await expect(f.service.assertProvisionedPurge(project, xpert.id)).rejects.toThrow()
    })

    it('rejects an unbound Assistant or unavailable provider before application purge', async () => {
        const f = fixture()
        const project = Object.assign(new XpertProject(), {
            ...ref,
            id: 'project',
            name: desired.name,
            status: 'archived'
        })
        jest.mocked(f.provider.resolve).mockResolvedValue({
            ...desired,
            status: 'archived',
            xpertId: 'other',
            viewKey: 'automotive__cases',
            selectionId: 'case'
        })
        await expect(f.service.assertProvisionedPurge(project, xpert.id)).rejects.toThrow()
        jest.mocked(f.provider.resolve).mockResolvedValue({
            ...desired,
            status: 'archived',
            viewKey: 'automotive__cases'
        })
        await expect(f.service.assertProvisionedPurge(project, xpert.id)).rejects.toThrow()
        f.plugins.length = 0
        await expect(f.service.assertProvisionedPurge(project, xpert.id)).rejects.toThrow()
    })

    it('cannot turn a removed application into platform-managed data', async () => {
        const { service, plugins } = fixture()
        plugins.length = 0
        await expect(service.assertPlatformLifecycle({ ...ref })).rejects.toThrow()
    })
    it('requires membership and an explicit Assistant connection when opening an entity Project', async () => {
        const { service, access } = fixture()
        access.assertCanRead.mockResolvedValue({ project: { ...ref }, role: 'member' })
        await expect(service.entry(ref, { projectId: 'project', xpertId: 'assistant' })).resolves.toMatchObject({
            kind: 'assistant',
            projectId: 'project',
            selectionId: 'case'
        })
        expect(access.assertCanUseXpert).toHaveBeenCalledWith('project', 'assistant')
        access.assertCanRead.mockRejectedValue(new Error('Forbidden'))
        await expect(service.entry(ref, { projectId: 'project', xpertId: 'assistant' })).rejects.toThrow('Forbidden')
    })
    it('resolves a declared launch Assistant and view from the saved Project pipeline binding', async () => {
        const f = fixture()
        const application = f.plugins[0].instance?.meta?.targetAppMeta as {
            xpert: { marketplace: { contents: object[] } }
        }
        const app = application.xpert.marketplace.contents[0] as {
            appConfig?: { assistantSuite?: { standaloneAssistants?: { key: string }[] } }
            projectTypes?: object[]
            projectPipelines?: unknown
        }
        app.projectTypes = [{ key: 'case', title: 'Case', binding: { kind: 'project' } }]
        app.appConfig = { assistantSuite: { standaloneAssistants: [{ key: 'solo' }] } }
        Object.assign(app, {
            projectPipelines: {
                scenarios: [
                    {
                        sopKey: 'case.close@1',
                        title: { en_US: 'Close' },
                        launchAssistant: { memberKey: 'solo', viewKey: 'finance__finance-workbench' },
                        targets: [{ contributionKey: 'finance', templateRef: 'case.close@1.0.0' }]
                    }
                ],
                entrypoints: [{ assistant: { memberKey: 'solo' }, projectTypeKey: 'case', sopKeys: ['case.close@1'] }]
            }
        })
        await expect(f.service.resolve(ref)).resolves.toMatchObject({
            binding: { kind: 'project' },
            setupDirectory: { scenarios: [{ launchAssistant: { viewKey: 'finance__finance-workbench' } }] }
        })
        const installation = {
            id: 'installation',
            tenantId: 'tenant',
            organizationId: 'org',
            status: 'ready',
            resourceRefs: { 'role:solo': 'solo' }
        }
        f.access.assertCanRead.mockResolvedValue({
            project: { ...ref, id: 'project', applicationInstallationId: installation.id },
            role: 'member'
        })
        f.installations.findOneBy.mockResolvedValue(installation)
        f.pipelineBindings.findOneBy.mockResolvedValue({
            definitionId: 'definition',
            configuration: { templateRef: 'case.close@1.0.0' }
        })
        f.pipelineDefinitions.findOneBy.mockResolvedValue({ templateKey: 'case.close', version: '1.0.0' })
        f.xperts.getAccessiblePublishedXpert.mockResolvedValue({
            id: 'solo',
            slug: 'solo-assistant',
            organizationId: 'org'
        })
        await expect(f.service.entryForProject('project')).resolves.toEqual({
            kind: 'assistant',
            xpertId: 'solo',
            slug: 'solo-assistant',
            projectId: 'project',
            viewKey: 'finance__finance-workbench'
        })
        expect(f.access.assertCanUseXpert).toHaveBeenCalledWith('project', 'solo')
    })
    it('only reads explicit typed contributions from the xpert target', () => {
        expect(projectApplicationDefinitions({ 'data-xpert': { marketplace: { contents: [definition] } } })).toEqual([])
        expect(() =>
            projectApplicationDefinitions({
                xpert: {
                    marketplace: {
                        contents: [
                            {
                                ...definition,
                                projectTypes: [{ key: 'case', title: 'Case', binding: { kind: 'unknown' } }]
                            }
                        ]
                    }
                }
            })
        ).toThrow()
    })
})

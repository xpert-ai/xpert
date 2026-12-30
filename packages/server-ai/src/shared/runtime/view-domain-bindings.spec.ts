import * as projectReads from '../../xpert-project/services/project-view-read-access'
import { WorkspaceFilesRuntimeCapabilityService } from './workspace-files-runtime-capability.service'
import { CollaborationService } from '../../collaboration/collaboration.service'
import { AnalyticsRuntimeService } from '../../../../server/src/analytics/analytics-runtime.service'
import { AssistantMiddlewareAccessService } from '../../xpert/middleware-access/assistant-middleware-access.service'
import { ContentResourceService } from '../../content-resource/content-resource.service'
import { ArtifactsService } from '../../artifacts/artifacts.service'
import { ArtifactUseGrantsRuntime } from '../../artifacts/group-references/artifact-use-grants.runtime'
import { AnalyticsAuthoringService } from '../../analytics/analytics-authoring.service'
import { AnalyticsDefinitionSharingService } from '../../analytics/analytics-definition-sharing.service'
import { KnowledgebaseDocumentsRuntimeService } from '../../knowledgebase/runtime/knowledgebase-documents-runtime.service'
import { ArtifactContentRuntimeService } from '../../artifacts/artifact-content-runtime.service'
import { ContentEditorsService } from '../../content-resource/content-editors.service'
import { DataSourceRuntimeService } from '../../../../server/src/data-source/data-source-runtime.service'
import { ForbiddenException } from '@nestjs/common'
import { pluginCallerOwner, withPluginCaller, ViewOperations, type PluginViewInvocation } from '@xpert-ai/server-core'
import {
    CollaborationRuntimeCapability,
    type RuntimePermission,
    ArtifactDraftsRuntimeCapability,
    ArtifactContentRuntimeCapability,
    ArtifactsRuntimeCapability,
    ArtifactUseGrantsRuntimeCapability,
    AnalyticsDefinitionAuthoringCapability,
    ActorTokenRuntimeCapability,
    ConnectorRuntimeCapability,
    AgentInvocationRuntimeCapability,
    AssistantMiddlewareAccessRuntimeCapability,
    ContentEditorsRuntimeCapability,
    ContentResourcesRuntimeCapability,
    KnowledgebaseDocumentsRuntimeCapability,
    ProjectProvisioningRuntimeCapability,
    AnalyticsRuntimeCapability,
    DataSourceRuntimeCapability,
    DefaultRuntimeCapabilityRegistry,
    ProjectAccessRuntimeCapability,
    ProjectConfigurationRuntimeCapability,
    ProjectFilesRuntimeCapability,
    ProjectKnowledgeRuntimeCapability,
    ProjectPipelineCommandsRuntimeCapability,
    RuntimeCapabilityProvider,
    SkillEngineeringManagementRuntimeCapability,
    ViewMiddlewareRuntimeCapability,
    WorkspaceFilesRuntimeCapability
} from '@xpert-ai/plugin-sdk'
import { snapshotRuntimePermissions } from '../../../../server/src/plugin/runtime-permissions'
import { recordProviderOrigin } from '../../../../server/src/plugin/provider-origin'
import { hostCapabilityBindings } from '../../runtime-bindings'
import { ScopedViewRuntimeFactory, middlewareParent } from './caller-capabilities'
import { capabilityMethodFor } from './capability-method'

const actor = { tenantId: 'tenant', organizationId: 'org', userId: 'member' }
const context = { ...actor, hostId: 'assistant', hostType: 'agent' as const, slots: [] }
const action = (actionKey: string) => ({ operation: ViewOperations.ExecuteAction, actionKey })

function allow(key: { id: string }, ...operations: string[]): RuntimePermission {
    return { type: 'runtime', capability: key.id, operations }
}
const drafts = allow(ArtifactDraftsRuntimeCapability, 'list', 'save')
const picker = { ...allow(ProjectAccessRuntimeCapability, 'listReadable'), assistantProjects: true as const }

function database(adapter: object) {
    const method = capabilityMethodFor<Database>({ id: DataSourceRuntimeCapability.id })
    @RuntimeCapabilityProvider(DataSourceRuntimeCapability)
    class Database {
        @method({ access: 'read' }) async open() {
            return adapter
        }
    }
    return new Database()
}

function fixture(name = 'live-dashboard', key = 'live-dashboard', permissions?: RuntimePermission[]) {
    const provider = {}
    const source = { kind: 'plugin' as const, pluginName: '@xpert-ai/plugin-' + name, scopeKey: 'org' }
    let active = true
    recordProviderOrigin(provider, {
        runtimePermissions: snapshotRuntimePermissions(permissions),
        name: source.pluginName,
        scopeKey: 'org',
        version: '1',
        active: () => active
    })
    const owner = pluginCallerOwner(provider, source)
    function run<T>(grant: Partial<PluginViewInvocation> | undefined, work: () => T) {
        return withPluginCaller(
            source,
            actor,
            work,
            undefined,
            owner,
            grant && {
                context:
                    name === 'db-studio'
                        ? { ...context, capabilities: { features: ['db-studio-explore', 'db-studio-changes'] } }
                        : context,
                key,
                features: [],
                operation: ViewOperations.ReadData,
                restricted: false,
                isDraft: false,
                ...grant
            }
        )
    }
    const root = new DefaultRuntimeCapabilityRegistry()
    const views = new ScopedViewRuntimeFactory(root, hostCapabilityBindings())
    const injected = views.registry()
    const access = capabilityMethodFor(ProjectAccessRuntimeCapability)
    const list = jest.fn<Promise<never[]>, [unknown]>().mockResolvedValue([])
    const assertAssistant = jest.fn()
    @RuntimeCapabilityProvider(ProjectAccessRuntimeCapability)
    class Access {
        @access({ access: 'read', maxArgs: 1 }) listReadable(input: unknown) {
            return list(input)
        }
        assertEdit(): never {
            throw new Error('unexpected')
        }
        @access({ access: 'read' }) assertAssistant(input: unknown) {
            return assertAssistant(input)
        }
        @access({ access: 'read' }) assertManage(): never {
            throw new Error('unexpected')
        }
    }
    const raw = new Access()
    const start = jest.fn(),
        write = jest.fn()
    const command = capabilityMethodFor<Commands>({ id: ProjectPipelineCommandsRuntimeCapability.id })
    @RuntimeCapabilityProvider(ProjectPipelineCommandsRuntimeCapability)
    class Commands {
        @command({ access: 'write' }) start(c: unknown) {
            return start(c)
        }
        @command({ access: 'write' }) decide() {
            throw new Error('unexpected')
        }
    }
    const file = capabilityMethodFor<Files>({ id: ProjectFilesRuntimeCapability.id })
    @RuntimeCapabilityProvider(ProjectFilesRuntimeCapability)
    class Files {
        @file({ access: 'write' }) write(input: unknown) {
            return write(input)
        }
        @file({ access: 'read' }) read() {
            return 'read'
        }
    }
    const draft = { list: jest.fn(), save: jest.fn(), publish: jest.fn(), setRecycled: jest.fn(), internal: jest.fn() }
    const draftMethod = capabilityMethodFor<Drafts>({ id: ArtifactDraftsRuntimeCapability.id })
    @RuntimeCapabilityProvider(ArtifactDraftsRuntimeCapability)
    class Drafts {
        @draftMethod({ access: 'read' }) list(...args: unknown[]) {
            return draft.list(...args)
        }
        @draftMethod({ access: 'write' }) save(...args: unknown[]) {
            return draft.save(...args)
        }
        @draftMethod({ access: 'write' }) publish() {
            return draft.publish()
        }
        @draftMethod({ access: 'write' }) setRecycled() {
            return draft.setRecycled()
        }
        internal() {
            return draft.internal()
        }
    }
    const secret = jest.fn()
    root.register(ProjectAccessRuntimeCapability.id, raw)
        .register(ProjectPipelineCommandsRuntimeCapability.id, new Commands())
        .register(ProjectFilesRuntimeCapability.id, new Files())
        .register(ArtifactDraftsRuntimeCapability.id, new Drafts())
        .register(AnalyticsRuntimeCapability.id, Object.create(AnalyticsRuntimeService.prototype))
        .register(SkillEngineeringManagementRuntimeCapability.id, { register: secret })
        .register(WorkspaceFilesRuntimeCapability.id, Object.create(WorkspaceFilesRuntimeCapabilityService.prototype))
        .register('platform.future.operations', { secret })
    return {
        run,
        root,
        views,
        injected,
        list,
        assertAssistant,
        start,
        write,
        draft,
        secret,
        unload: () => {
            active = false
        }
    }
}

describe('View domain operations', () => {
    it('keeps mixed worker and View paths separate and binds app storage to the calling plugin', () => {
        const f = fixture('notes', 'work')
        const write = jest.fn()
        const read = jest.fn()
        const storage = {
            read,
            list: jest.fn(),
            write,
            mkdir: jest.fn(),
            remove: jest.fn(),
            withLock: jest.fn(),
            backend: f.secret
        }
        const appData = jest.fn().mockReturnValue(storage)
        const createScopedApi = jest.fn().mockReturnValue({ appData })
        f.root.register(
            WorkspaceFilesRuntimeCapability.id,
            Object.assign(Object.create(WorkspaceFilesRuntimeCapabilityService.prototype), { createScopedApi })
        )
        const saved = f.run({}, () => {
            const api = f.injected.require(WorkspaceFilesRuntimeCapability)
            expect(api).toBe(f.views.create().capabilities.require(WorkspaceFilesRuntimeCapability))
            expect(() => api.appData({ pluginName: 'other' })).toThrow(ForbiddenException)
            expect(() => api.appData({ pluginName: '@xpert-ai/plugin-notes', projectId: 'other' })).toThrow(
                ForbiddenException
            )
            const data = api.appData({ pluginName: '@xpert-ai/plugin-notes' })
            expect(data.write).toBeUndefined()
            expect('backend' in data).toBe(false)
            return { data, api }
        })
        expect(createScopedApi).toHaveBeenCalledWith(expect.objectContaining({ ...actor, xpertId: 'assistant' }))
        expect(() => saved.api.appData({ pluginName: '@xpert-ai/plugin-notes' })).toThrow()
        expect(() => saved.data.read('file')).toThrow()
        f.run(action('save'), () => {
            const api = f.injected.require(WorkspaceFilesRuntimeCapability)
            api.appData({ pluginName: '@xpert-ai/plugin-notes' }).write('file', 'data')
        })
        expect(write).toHaveBeenCalledTimes(1)
    })
    it('binds explicit personal file transfers to the current user even inside a project', () => {
        const f = fixture('example', 'editor')
        const writeRuntimeBuffer = jest.fn()
        const createScopedApi = jest.fn().mockReturnValue({ writeRuntimeBuffer })
        f.root.register(
            WorkspaceFilesRuntimeCapability.id,
            Object.assign(Object.create(WorkspaceFilesRuntimeCapabilityService.prototype), { createScopedApi })
        )
        f.run({ ...action('save'), context: { ...context, hostType: 'project', hostId: 'p' } }, () => {
            const files = f.injected.require(WorkspaceFilesRuntimeCapability)
            const upload = (userId: string) =>
                Reflect.apply(files.writeRuntimeBuffer, files, [{ catalog: 'users', userId }])
            expect(() => upload('foreign')).toThrow(ForbiddenException)
            upload(actor.userId)
            expect(createScopedApi).toHaveBeenLastCalledWith({ ...actor, scopeId: actor.userId, catalog: 'users' })
            expect(writeRuntimeBuffer).toHaveBeenCalledTimes(1)
        })
    })
    it('binds collaborative operations to the authorized project with no raw binding API', () => {
        const f = fixture('editor', 'work')
        const ensureDocument = jest.fn()
        const createScopedApi = jest.fn().mockReturnValue({ ensureDocument })
        f.root.register(
            CollaborationRuntimeCapability.id,
            Object.assign(Object.create(CollaborationService.prototype), { createScopedApi })
        )
        f.run({ ...action('open'), context: { ...context, hostType: 'project', hostId: 'project' } }, () => {
            const api = f.injected.require(CollaborationRuntimeCapability)
            expect(Object.keys(api)).toEqual(['ensureDocument'])
            Reflect.apply(api.ensureDocument, api, [{}])
        })
        expect(createScopedApi).toHaveBeenCalledWith(expect.objectContaining({ ...actor, projectId: 'project' }))
        expect(ensureDocument).toHaveBeenCalledTimes(1)
    })

    it('distinguishes legacy, empty and unrecognized requests without exporting raw services', () => {
        const legacy = fixture('legacy', 'example')
        legacy.run(action('custom'), () => {
            const drafts = legacy.injected.require(ArtifactDraftsRuntimeCapability)
            expect(drafts.publish).toBeDefined()
            expect(drafts.save).toBeDefined()
            expect('internal' in drafts).toBe(false)
            expect(legacy.injected.get('platform.future.operations')).toBeUndefined()
        })
        legacy.run({}, () => expect(legacy.injected.require(ArtifactDraftsRuntimeCapability).save).toBeUndefined())
        for (const spec of [
            [],
            [allow(ArtifactDraftsRuntimeCapability)],
            [allow(ArtifactDraftsRuntimeCapability, 'internal')]
        ]) {
            const f = fixture('third-party', 'example', spec)
            f.run(action('custom'), () => expect(f.injected.has(ArtifactDraftsRuntimeCapability)).toBe(false))
        }
    })
    it('a new provider can request one published operation without registering a package or action in the host', () => {
        const f = fixture('independent', 'custom', [
            allow(ArtifactDraftsRuntimeCapability, 'save', 'internal'),
            allow(AssistantMiddlewareAccessRuntimeCapability, 'runAsAssistant'),
            allow(ActorTokenRuntimeCapability, 'getToken')
        ])
        f.root.register(AssistantMiddlewareAccessRuntimeCapability.id, { runAsAssistant: f.secret })
        f.root.register(ActorTokenRuntimeCapability.id, { getToken: f.secret })
        f.run(action('write'), () => {
            expect(Object.keys(f.injected.require(ArtifactDraftsRuntimeCapability))).toEqual(['save'])
            expect(f.injected.has(AssistantMiddlewareAccessRuntimeCapability)).toBe(false)
            expect(f.injected.has(ActorTokenRuntimeCapability)).toBe(false)
        })
        f.run(action('other'), () =>
            expect(Object.keys(f.injected.require(ArtifactDraftsRuntimeCapability))).toEqual(['save'])
        )
    })

    it('pins dashboard project queries and exposes no inherited management or mutation', async () => {
        const f = fixture('dashboard', 'picker', [picker])
        const cached = f.injected.require(SkillEngineeringManagementRuntimeCapability).register
        await f.run(action('projects'), async () => {
            const view = f.views.create().capabilities
            const api = view.require(ProjectAccessRuntimeCapability)
            expect(f.injected.require(ProjectAccessRuntimeCapability)).toBe(api)
            expect(Object.keys(api)).toEqual(['listReadable'])
            await api.listReadable({ actor, filter: { assistantId: 'other' } })
            expect(f.list).toHaveBeenCalledWith({ actor, filter: { assistantId: 'assistant' } })
            const parent = new DefaultRuntimeCapabilityRegistry([], middlewareParent(f.injected))
            for (const reader of [f.injected, view, parent]) {
                for (const id of [
                    ArtifactDraftsRuntimeCapability.id,
                    AnalyticsRuntimeCapability.id,
                    ProjectPipelineCommandsRuntimeCapability.id,
                    SkillEngineeringManagementRuntimeCapability.id,
                    ViewMiddlewareRuntimeCapability.id,
                    'platform.future.operations',
                    'platform.analytics.future'
                ]) {
                    expect(reader.has(id)).toBe(false)
                    expect(reader.get(id)).toBeUndefined()
                    expect(() => reader.require(id)).toThrow()
                }
            }
            expect(() => Reflect.apply(cached, null, [{}])).toThrow(ForbiddenException)
        })
        expect(f.secret).not.toHaveBeenCalled()
    })
    it('keeps membership checks bound to the caller, including cross-project checks and async actor refusals', async () => {
        const f = fixture('board', 'picker', [allow(ProjectAccessRuntimeCapability, 'listReadable', 'assertAssistant')])
        const saved = await f.run(
            { operation: ViewOperations.ReadEntry, context: { ...context, hostType: 'project', hostId: 'own' } },
            async () => {
                const api = f.injected.require(ProjectAccessRuntimeCapability)
                for (const other of [{ userId: 'other' }, { tenantId: 'other' }, { organizationId: 'other' }]) {
                    await expect(api.listReadable({ actor: { ...actor, ...other } })).rejects.toBeInstanceOf(
                        ForbiddenException
                    )
                }
                expect(f.list).not.toHaveBeenCalled()
                const supplied = { ...actor, extra: 'not trusted' }
                await Reflect.apply(api.listReadable, api, [{ actor: supplied, projectIds: ['sibling'] }, 'private'])
                expect(f.list).toHaveBeenCalledWith({ actor, projectIds: ['sibling'] })
                expect(f.list.mock.calls[0][0]).not.toHaveProperty('actor.extra')
                await api.assertAssistant({ actor, projectId: 'other', assistantId: 'assistant' })
                expect(f.assertAssistant).toHaveBeenCalledWith({ actor, projectId: 'other', assistantId: 'assistant' })
                return api.listReadable
            }
        )
        expect(() => saved({ actor })).toThrow(ForbiddenException)
        expect(f.list).toHaveBeenCalledTimes(1)
    })
    it('keeps the assistant picker scoped without disabling project membership checks', async () => {
        const f = fixture('board', 'picker', [{ ...picker, operations: ['listReadable', 'assertAssistant'] }])
        await f.run({ context: { ...context, hostType: 'project', hostId: 'own' } }, async () => {
            const access = f.injected.require(ProjectAccessRuntimeCapability)
            expect(() => access.listReadable({ actor })).toThrow(ForbiddenException)
            expect(f.list).not.toHaveBeenCalled()
            await access.assertAssistant({ actor, projectId: 'own', assistantId: 'assistant' })
            expect(f.assertAssistant).toHaveBeenCalledWith({ actor, projectId: 'own', assistantId: 'assistant' })
        })
    })
    it('denies discovery, entry, restricted and nested grants, even in the same plugin', () => {
        const f = fixture('board', 'board', [drafts])
        for (const grant of [
            undefined,
            { operation: ViewOperations.ReadEntry },
            { restricted: true, ...action('save') }
        ]) {
            f.run(grant, () => {
                expect(f.injected.has(ArtifactDraftsRuntimeCapability)).toBe(false)
                expect(f.injected.has(ProjectAccessRuntimeCapability)).toBe(false)
            })
        }
        f.run(action('save'), () => {
            const api = f.injected.require(ArtifactDraftsRuntimeCapability)
            f.run(action('publish'), () => {
                expect(f.injected.get(ArtifactDraftsRuntimeCapability)).toBeUndefined()
                expect(() => Reflect.apply(api.save, api, [{}])).toThrow(ForbiddenException)
            })
        })
        expect(f.draft.save).not.toHaveBeenCalled()
    })
    it('separates data and actions and rejects undeclared, deferred and detached calls', async () => {
        const f = fixture('board', 'board', [drafts])
        const read = f.run({}, () => f.injected.require(ArtifactDraftsRuntimeCapability))
        expect(Object.keys(read)).toEqual(['list'])
        expect(() => read.list([])).toThrow(ForbiddenException)
        const saved = f.run(action('save'), () => {
            const api = f.injected.require(ArtifactDraftsRuntimeCapability)
            expect(api.publish).toBeUndefined()
            expect('internal' in api).toBe(false)
            expect(() => Reflect.apply(api.save, api, [{ actor: { ...actor, userId: 'other' } }])).toThrow(
                ForbiddenException
            )
            Reflect.apply(api.save, api, [{}])
            return api.save
        })
        f.run(action('publish'), () => {
            expect(() => Reflect.apply(saved, null, [{}])).toThrow(ForbiddenException)
            expect(f.injected.require(ArtifactDraftsRuntimeCapability).save).toBeDefined()
        })
        expect(f.draft.save).toHaveBeenCalledTimes(1)
        let release: () => void
        f.draft.list.mockImplementation(
            () =>
                new Promise((resolve) => {
                    release = () => resolve([])
                })
        )
        const { pending } = f.run({}, () => ({ pending: f.injected.require(ArtifactDraftsRuntimeCapability).list([]) }))
        release!()
        await expect(pending).rejects.toThrow(ForbiddenException)
    })
    it('restricts pipeline commands to the approved operation, provider, actor and project', () => {
        const f = fixture('factory-operations', 'factory-case-workspace', [
            allow(ProjectPipelineCommandsRuntimeCapability, 'start')
        ])
        for (const grant of [
            {},
            { restricted: true, ...action('start_pipeline') },
            { operation: ViewOperations.ExecuteAction }
        ]) {
            f.run(grant, () => expect(f.injected.has(ProjectPipelineCommandsRuntimeCapability)).toBe(false))
        }
        const call = fixture('other', 'other', [drafts])
        call.run(action('start_pipeline'), () =>
            expect(call.injected.has(ProjectPipelineCommandsRuntimeCapability)).toBe(false)
        )
        f.run({ ...action('start_pipeline'), context: { ...context, hostType: 'project', hostId: 'own' } }, () => {
            const commands = f.views.create().capabilities.require(ProjectPipelineCommandsRuntimeCapability)
            expect(commands).toBe(f.injected.require(ProjectPipelineCommandsRuntimeCapability))
            const input = { actor, projectId: 'own' }
            expect(() => Reflect.apply(commands.start, commands, [{ ...input, projectId: 'other' }])).toThrow()
            expect(() =>
                Reflect.apply(commands.start, commands, [{ ...input, actor: { ...actor, tenantId: 'other' } }])
            ).toThrow()
            expect(commands.decide).toBeUndefined()
            Reflect.apply(commands.start, commands, [{ ...input, bypass: true }])
            expect(f.start).toHaveBeenCalledWith(input)
        })
        expect(f.start).toHaveBeenCalledTimes(1)
    })
    it('keeps the assistant and knowledge payload while replacing the supplied actor', () => {
        const f = fixture('board', 'settings', [
            allow(ProjectConfigurationRuntimeCapability, 'get'),
            allow(ProjectKnowledgeRuntimeCapability, 'ensureBinding')
        ])
        const read = jest.fn(),
            create = jest.fn()
        const config = capabilityMethodFor<Config>({ id: ProjectConfigurationRuntimeCapability.id })
        @RuntimeCapabilityProvider(ProjectConfigurationRuntimeCapability)
        class Config {
            @config({ access: 'read' }) get(input: unknown) {
                return read(input)
            }
        }
        const knowledge = capabilityMethodFor<Knowledge>({ id: ProjectKnowledgeRuntimeCapability.id })
        @RuntimeCapabilityProvider(ProjectKnowledgeRuntimeCapability)
        class Knowledge {
            @knowledge({ access: 'write' }) ensureBinding(input: unknown) {
                return create(input)
            }
        }
        f.root.register(ProjectConfigurationRuntimeCapability.id, new Config())
        f.root.register(ProjectKnowledgeRuntimeCapability.id, new Knowledge())
        const project = { ...context, hostType: 'project' as const, hostId: 'own' }
        const supplied = { ...actor, extra: 'ignored' }
        f.run({ ...action('settings'), context: project }, () => {
            const config = f.injected.require(ProjectConfigurationRuntimeCapability)
            const knowledge = f.injected.require(ProjectKnowledgeRuntimeCapability)
            config.get({ actor: supplied, projectId: 'own', assistantId: 'assistant' })
            knowledge.ensureBinding({ actor: supplied, projectId: 'own', title: 'Team' })
            expect(() => config.get({ actor, projectId: 'other' })).toThrow(ForbiddenException)
            expect(() => knowledge.ensureBinding({ actor, projectId: 'other', title: 'Team' })).toThrow(
                ForbiddenException
            )
        })
        expect(read.mock.calls).toEqual([[{ actor, projectId: 'own', assistantId: 'assistant' }]])
        expect(create.mock.calls).toEqual([[{ actor, projectId: 'own', title: 'Team' }]])
    })
    it('shares declared file writes across action transports, never reads', () => {
        const f = fixture('board', 'file', [allow(ProjectFilesRuntimeCapability, 'write')])
        const input = { actor, projectId: 'own', path: 'file', buffer: Buffer.from('contents'), expectedHash: null }
        f.run({}, () => expect(f.injected.has(ProjectFilesRuntimeCapability)).toBe(false))
        for (const operation of [ViewOperations.ExecuteAction, ViewOperations.ExecuteFileAction]) {
            f.run({ operation, actionKey: 'upload' }, () =>
                f.injected.require(ProjectFilesRuntimeCapability).write(input)
            )
        }
        expect(f.write).toHaveBeenCalledWith(input)
        expect(f.write).toHaveBeenCalledTimes(2)
    })
    it('allows entry access checks without granting authoring operations', () => {
        const f = fixture('spaces', 'workspace', [
            allow(AssistantMiddlewareAccessRuntimeCapability, 'assertAccess'),
            drafts
        ])
        f.root.register(
            AssistantMiddlewareAccessRuntimeCapability.id,
            Object.create(AssistantMiddlewareAccessService.prototype)
        )
        f.run({ operation: ViewOperations.ReadEntry }, () => {
            expect(Object.keys(f.injected.require(AssistantMiddlewareAccessRuntimeCapability))).toEqual([
                'assertAccess'
            ])
            expect(f.injected.has(ArtifactDraftsRuntimeCapability)).toBe(false)
        })
    })
    it('rechecks the Dashboard picker target without carrying group authority to another project', async () => {
        const f = fixture('board', 'board', [
            {
                ...allow(ContentResourcesRuntimeCapability, 'discovery.list'),
                assistantProjects: true,
                resourceType: 'xpert.live-dashboard'
            }
        ])
        const list = jest.fn().mockResolvedValue({ items: [] })
        const discoveryMethod = capabilityMethodFor(ContentResourcesRuntimeCapability, 'discovery')
        class Discovery {
            @discoveryMethod({ access: 'read' }) list(...args: unknown[]) {
                return list(...args)
            }
        }
        f.root.register(
            ContentResourcesRuntimeCapability.id,
            Object.assign(Object.create(ContentResourceService.prototype), { discovery: new Discovery() })
        )
        const host = {
            ...context,
            runtimeScope: {
                projectId: 'current',
                conversationId: 'conversation',
                dataScopeKey: 'current',
                workspaceFiles: { catalog: 'projects' as const, scopeId: 'current' }
            }
        }
        const browse = (projectId: string, conversationId?: string, op = 'available-dashboards') =>
            f.run({ ...action(op), context: host }, () => {
                const api = f.injected.require(ContentResourcesRuntimeCapability).discovery
                return api.list({ actor, projectId, conversationId }, { typeId: 'other' })
            })
        await browse('current', 'conversation')
        expect(list).toHaveBeenCalledWith(
            { actor, projectId: 'current', assistantId: 'assistant', conversationId: 'conversation' },
            { typeId: 'xpert.live-dashboard' }
        )
        await expect(browse('other', 'conversation')).rejects.toThrow(ForbiddenException)
        await expect(browse('current', 'elsewhere')).rejects.toThrow(ForbiddenException)
        expect(f.assertAssistant).not.toHaveBeenCalled()
        f.assertAssistant
            .mockResolvedValueOnce({ projectId: 'other' })
            .mockResolvedValueOnce({ projectId: 'other', archived: true })
            .mockRejectedValueOnce(new ForbiddenException())
        await browse('other')
        expect(f.assertAssistant).toHaveBeenCalledWith({ actor, projectId: 'other', assistantId: 'assistant' })
        expect(list).toHaveBeenLastCalledWith({ actor, projectId: 'other' }, { typeId: 'xpert.live-dashboard' })
        await expect(browse('other', undefined, 'asset-context')).rejects.toThrow(ForbiddenException)
        await expect(browse('other')).rejects.toThrow(ForbiddenException)
        expect(list).toHaveBeenCalledTimes(2)
    })
    it('filters sharing, grants and nested authoring by callback type and plugin permissions', () => {
        const f = fixture('board', 'board', [
            allow(ArtifactsRuntimeCapability, 'getArtifactShare', 'ensureArtifactShare'),
            allow(ArtifactUseGrantsRuntimeCapability, 'targets', 'offer'),
            allow(AnalyticsDefinitionAuthoringCapability, 'sharing.inspect', 'sharing.authorizeOrganization')
        ])
        f.root
            .register(ArtifactsRuntimeCapability.id, Object.create(ArtifactsService.prototype))
            .register(ArtifactUseGrantsRuntimeCapability.id, Object.create(ArtifactUseGrantsRuntime.prototype))
            .register(
                AnalyticsDefinitionAuthoringCapability.id,
                Object.assign(Object.create(AnalyticsAuthoringService.prototype), {
                    sharing: Object.create(AnalyticsDefinitionSharingService.prototype)
                })
            )
        f.run({}, () => {
            expect(Object.keys(f.injected.require(ArtifactsRuntimeCapability))).toEqual(['getArtifactShare'])
            expect(Object.keys(f.injected.require(ArtifactUseGrantsRuntimeCapability))).toEqual(['targets'])
            expect(Object.keys(f.injected.require(AnalyticsDefinitionAuthoringCapability).sharing!)).toEqual([
                'inspect'
            ])
        })
        f.run(action('share'), () => {
            expect(Object.keys(f.injected.require(ArtifactsRuntimeCapability))).toEqual([
                'getArtifactShare',
                'ensureArtifactShare'
            ])
            expect(Object.keys(f.injected.require(ArtifactUseGrantsRuntimeCapability))).toEqual(['targets', 'offer'])
            expect(Object.keys(f.injected.require(AnalyticsDefinitionAuthoringCapability).sharing!)).toEqual([
                'inspect',
                'authorizeOrganization'
            ])
        })
    })
    it('shares permissions across Views without sharing a previous callback handle', () => {
        const f = fixture('library', 'data', [drafts, allow(ArtifactContentRuntimeCapability, 'write')])
        f.root.register(ArtifactContentRuntimeCapability.id, Object.create(ArtifactContentRuntimeService.prototype))
        const handle = f.run(action('save'), () => f.injected.require(ArtifactContentRuntimeCapability))
        f.run({ key: 'document', ...action('edit') }, () => {
            expect(Object.keys(f.injected.require(ArtifactContentRuntimeCapability))).toEqual(['write'])
            expect(f.injected.require(ArtifactDraftsRuntimeCapability).publish).toBeUndefined()
            expect(() => Reflect.apply(handle.write, handle, [{}])).toThrow(ForbiddenException)
        })
    })
    it('limits published project previews to a scoped document status lookup during the read', async () => {
        const docs = KnowledgebaseDocumentsRuntimeCapability
        const f = fixture('documents', 'intake', [
            allow(docs, 'getDocumentStatus', 'listDocuments', 'readSource', 'deleteDocuments')
        ])
        const execute = jest.fn()
        const item = {
            id: 'document',
            knowledgebaseId: 'kb',
            name: 'Demo.pdf',
            mimeType: 'application/pdf',
            filePath: 'files/Demo.pdf',
            metadata: { secret: true }
        }
        const findAll = jest.fn().mockResolvedValue({ items: [item] })
        f.root.register(
            docs.id,
            Object.assign(Object.create(KnowledgebaseDocumentsRuntimeService.prototype), {
                commandBus: { execute },
                documents: { findAll }
            })
        )
        const view = {
            restricted: true,
            previewViewKey: 'documents__intake',
            context: { ...context, hostState: { publicWorkbenchOnly: true, publicProjectId: 'project' } }
        }
        const active = jest.spyOn(projectReads, 'projectViewRead').mockReturnValue({
            ...actor,
            ownerId: 'owner',
            assistantId: 'assistant',
            assistantWorkspaceId: 'space',
            projectId: 'project',
            viewKey: view.previewViewKey,
            readActions: []
        })
        try {
            for (const operation of [ViewOperations.ReadData, 'file'] as const) {
                await f.run({ ...view, operation }, async () => {
                    const api = f.injected.require(docs)
                    expect(Object.keys(api)).toEqual(['getDocumentStatus'])
                    expect(() => api.getDocumentStatus({ documentIds: ['document'] })).toThrow(ForbiddenException)
                    const input = { knowledgebaseId: 'kb', documentIds: ['document'] }
                    expect(() => api.getDocumentStatus({ ...input, documentIds: [''] })).toThrow(ForbiddenException)
                    active.mockReturnValueOnce(null)
                    expect(() => api.getDocumentStatus(input)).toThrow(ForbiddenException)
                    const result = await api.getDocumentStatus(input)
                    expect(result.documents[0].filePath).toBe(operation === 'file' ? item.filePath : undefined)
                    expect(result.documents[0]).not.toHaveProperty('metadata')
                    expect(findAll).toHaveBeenCalledWith(
                        expect.objectContaining({
                            where: expect.objectContaining({
                                tenantId: actor.tenantId,
                                organizationId: actor.organizationId,
                                knowledgebaseId: 'kb',
                                knowledgebase: expect.objectContaining({ workspaceId: 'space' })
                            })
                        })
                    )
                    findAll.mockResolvedValueOnce({ items: [] })
                    await expect(api.getDocumentStatus(input)).rejects.toThrow(ForbiddenException)
                    findAll.mockResolvedValueOnce({ items: [{ ...item, disabled: true }] })
                    await expect(api.getDocumentStatus(input)).rejects.toThrow(ForbiddenException)
                    expect(active).toHaveBeenCalledWith('project', view.previewViewKey)
                })
            }
            expect(execute).not.toHaveBeenCalled()
            for (const extra of [{ previewViewKey: undefined }, { isDraft: true }, action('save')]) {
                f.run({ ...view, ...extra }, () => expect(f.injected.get(docs)).toBeUndefined())
            }
            active.mockReturnValue(null)
            f.run(view, () => expect(f.injected.get(docs)).toBeUndefined())
            await f.run({}, async () => {
                execute.mockResolvedValueOnce({ documents: [] })
                await f.injected.require(docs).getDocumentStatus({ documentIds: ['document'] })
                expect(execute).toHaveBeenCalledTimes(1)
            })
        } finally {
            active.mockRestore()
        }
    })
    it('does not turn a file action into a general write or delete grant', () => {
        const docs = KnowledgebaseDocumentsRuntimeCapability
        const f = fixture('bom', 'intake', [
            allow(WorkspaceFilesRuntimeCapability, 'readBuffer', 'uploadBuffer'),
            allow(docs, 'listDocuments', 'createDocuments', 'importArchive')
        ])
        f.root.register(docs.id, Object.create(KnowledgebaseDocumentsRuntimeService.prototype))
        const fileAction = (actionKey: string) => ({ operation: ViewOperations.ExecuteFileAction, actionKey })
        f.run({}, () => {
            expect(f.injected.require(WorkspaceFilesRuntimeCapability).uploadBuffer).toBeUndefined()
            expect(Object.keys(f.injected.require(docs))).toEqual(['listDocuments'])
        })
        f.run(fileAction('upload_reference_package'), () => {
            expect(f.injected.require(WorkspaceFilesRuntimeCapability).uploadBuffer).toBeDefined()
            expect(Object.keys(f.injected.require(docs)).sort()).toEqual([
                'createDocuments',
                'importArchive',
                'listDocuments'
            ])
        })
        const editor = fixture('docx-editor', 'file', [allow(ContentEditorsRuntimeCapability, 'readFile', 'writeFile')])
        editor.root.register(ContentEditorsRuntimeCapability.id, Object.create(ContentEditorsService.prototype))
        editor.run({}, () => expect(editor.injected.require(ContentEditorsRuntimeCapability).writeFile).toBeUndefined())
        editor.run(fileAction('file.save'), () =>
            expect(editor.injected.require(ContentEditorsRuntimeCapability).writeFile).toBeDefined()
        )
    })
    it('does not allow delegation, token issuance or model or connector access through the injected registry', () => {
        const f = fixture('code-review', 'code_review.workspace')
        for (const key of [ActorTokenRuntimeCapability, ConnectorRuntimeCapability, AgentInvocationRuntimeCapability])
            f.root.register(key.id, { operation: f.secret })
        f.root.register(
            AssistantMiddlewareAccessRuntimeCapability.id,
            Object.create(AssistantMiddlewareAccessService.prototype)
        )
        f.run(action('repository.save'), () => {
            for (const reader of [f.injected, f.views.create().capabilities]) {
                for (const key of [
                    ActorTokenRuntimeCapability,
                    ConnectorRuntimeCapability,
                    AgentInvocationRuntimeCapability
                ])
                    expect(reader.has(key.id)).toBe(false)
                expect(reader.require(AssistantMiddlewareAccessRuntimeCapability).runAsAssistant).toBeUndefined()
            }
        })
        expect(f.secret).not.toHaveBeenCalled()
    })
    it('pins project provisioning to the current assistant and project', () => {
        const f = fixture('factory-operations', 'factory-case-workspace', [
            allow(ProjectProvisioningRuntimeCapability, 'ensure')
        ])
        const ensure = jest.fn()
        const command = capabilityMethodFor<Provisioning>({ id: ProjectProvisioningRuntimeCapability.id })
        @RuntimeCapabilityProvider(ProjectProvisioningRuntimeCapability)
        class Provisioning {
            @command({ access: 'write' }) ensure(input: unknown) {
                return ensure(input)
            }
        }
        f.root.register(ProjectProvisioningRuntimeCapability.id, new Provisioning())
        const host = {
            ...context,
            runtimeScope: {
                projectId: 'own',
                conversationId: null,
                dataScopeKey: 'own',
                workspaceFiles: { catalog: 'projects' as const, scopeId: 'own' }
            }
        }
        f.run({ ...action('create_demo_incident'), context: host }, () => {
            const api = f.injected.require(ProjectProvisioningRuntimeCapability)
            const input = { xpertId: 'assistant', projectId: 'own', name: 'A', status: 'active' as const }
            expect(() => api.ensure({ ...input, xpertId: 'other' })).toThrow(ForbiddenException)
            expect(() => api.ensure({ ...input, projectId: 'other' })).toThrow(ForbiddenException)
            api.ensure(input)
            expect(ensure).toHaveBeenCalledTimes(1)
        })
    })
    it('never exports raw database open or management outside an authorized DB Studio callback', () => {
        const f = fixture('external', 'ordinary', [allow(DataSourceRuntimeCapability, 'open', 'list', 'assertManage')])
        f.root.register(DataSourceRuntimeCapability.id, Object.create(DataSourceRuntimeService.prototype))
        for (const grant of [{}, action('transaction'), { ...action('transaction'), key: 'db_studio_workbench' }]) {
            f.run(grant, () => expect(Object.keys(f.injected.require(DataSourceRuntimeCapability))).toEqual(['list']))
        }
    })

    it('rejects a service with only SDK metadata, a shadowed method and a substituted group', () => {
        const f = fixture()
        @RuntimeCapabilityProvider(ArtifactContentRuntimeCapability)
        class Bare {
            read() {
                return 'private'
            }
        }
        for (const provider of [
            new Bare(),
            Object.assign(Object.create(ArtifactContentRuntimeService.prototype), { read: jest.fn() })
        ]) {
            f.root.register(ArtifactContentRuntimeCapability.id, provider)
            f.run({}, () => expect(f.injected.has(ArtifactContentRuntimeCapability)).toBe(false))
        }
        f.root.register(
            AnalyticsDefinitionAuthoringCapability.id,
            Object.assign(Object.create(AnalyticsAuthoringService.prototype), {
                sharing: { inspect: jest.fn() }
            })
        )
        f.run({}, () => expect(f.injected.require(AnalyticsDefinitionAuthoringCapability).sharing).toBeUndefined())
    })

    it('keeps a retained database transaction bound to one loader registration', async () => {
        const key = 'db_studio_workbench'
        const permissions = [allow(DataSourceRuntimeCapability, 'open')]
        const f = fixture('db-studio', key, permissions)
        const other = fixture('db-studio', key, permissions)
        const limited = fixture('db-studio', key, [allow(DataSourceRuntimeCapability, 'list')])
        limited.root.register(DataSourceRuntimeCapability.id, Object.create(DataSourceRuntimeService.prototype))
        limited.run(action('transaction'), () =>
            expect(limited.injected.require(DataSourceRuntimeCapability).open).toBeUndefined()
        )
        const db = { transaction: jest.fn(), query: jest.fn(), close: jest.fn() }
        f.root.register(DataSourceRuntimeCapability.id, database(db))
        const session = await f.run(action('transaction'), async () => {
            const handle = await f.injected.require(DataSourceRuntimeCapability).open({ actor, dataSourceId: 'db' })
            await handle.transaction('begin')
            return handle
        })
        await expect(
            other.run(action('run_query'), () => Reflect.apply(session.query, session, [{ mode: 'read' }]))
        ).rejects.toThrow(ForbiddenException)
        expect(db.query).not.toHaveBeenCalled()
        await f.run(action('transaction'), () => session.transaction('rollback'))
        await session.close()
    })
    it('keeps explicit database transactions usable only under a freshly authorized matching callback', async () => {
        const f = fixture('db-studio', 'db_studio_workbench')
        const db = { transaction: jest.fn(), query: jest.fn(), close: jest.fn() }
        f.root.register(DataSourceRuntimeCapability.id, database(db))
        const open = () => f.injected.require(DataSourceRuntimeCapability).open({ actor, dataSourceId: 'db' })
        const one = await f.run({}, open)
        await expect(f.run(action('transaction'), () => one.transaction('begin'))).rejects.toThrow()
        const unused = await f.run(action('transaction'), open)
        await expect(f.run(action('transaction'), () => unused.transaction('begin'))).rejects.toThrow()
        const session = await f.run(action('transaction'), async () => {
            const handle = await open()
            await handle.transaction('begin')
            return handle
        })
        await expect(
            f.run(action('execute_plan'), () => session.query({ mode: 'write', sql: 'test' }))
        ).rejects.toThrow()
        await expect(f.run(action('run_query'), () => session.query({ mode: 'write', sql: 'test' }))).rejects.toThrow()
        await expect(
            f.run(
                { ...action('run_query'), context: { ...context, capabilities: { features: ['db-studio-explore'] } } },
                () => session.query({ mode: 'read', sql: 'test' })
            )
        ).rejects.toThrow()
        expect(db.query).not.toHaveBeenCalled()
        await f.run(action('run_query'), () => session.query({ mode: 'read', sql: 'test' }))
        expect(db.query).toHaveBeenCalledTimes(1)
        await expect(session.transaction('commit')).rejects.toThrow()
        await expect(f.run({}, () => session.transaction('commit'))).rejects.toThrow()
        await expect(
            f.run(
                {
                    ...action('transaction'),
                    context: {
                        ...context,
                        hostId: 'other',
                        capabilities: { features: ['db-studio-explore', 'db-studio-changes'] }
                    }
                },
                () => session.transaction('commit')
            )
        ).rejects.toThrow()
        await f.run(action('transaction'), () => session.transaction('commit'))
        expect(db.transaction).toHaveBeenCalledTimes(2)
        await expect(f.run(action('run_query'), () => session.query({ mode: 'read', sql: 'test' }))).rejects.toThrow()
        f.unload()
        await expect(f.run(action('transaction'), () => session.transaction('commit'))).rejects.toThrow()
        await session.close()
        expect(db.close).toHaveBeenCalledTimes(1)
    })
})

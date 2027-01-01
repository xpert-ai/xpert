import { IncomingMessage, ServerResponse } from 'node:http'
import { ForbiddenException } from '@nestjs/common'
import { Socket } from 'node:net'
import { AIPermissionsEnum, type IApiPrincipal, SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { capabilityMethodFor } from '../../shared/runtime/capability-method'
import { hostCapabilityBindings } from '../../runtime-bindings'
import { pluginCallerOwner, withPluginCaller } from '@xpert-ai/server-core'
import { ProjectPipelinePortfolioService } from '../pipeline/queries/pipeline-portfolio.service'
import { snapshotRuntimePermissions } from '../../../../server/src/plugin/runtime-permissions'
import { recordProviderOrigin } from '../../../../server/src/plugin/provider-origin'
import {
    als,
    type RuntimePermission,
    createRuntimeCapability,
    DefaultRuntimeCapabilityRegistry,
    RuntimeCapabilityProvider,
    ProjectAccessRuntimeCapability,
    ProjectPipelinePortfolioRuntimeCapability,
    RequestContext,
    ProjectPipelineCatalogRuntimeCapability,
    ProjectPipelineCommandsRuntimeCapability
} from '@xpert-ai/plugin-sdk'
import { ScopedViewRuntimeFactory } from '../../shared/runtime/caller-capabilities'

const source = { kind: 'plugin' as const, pluginName: '@xpert-ai/plugin-code-review', scopeKey: 'global' }
const actor = { tenantId: 'tenant', organizationId: 'org', userId: 'operator' }
const context = { actor, projectId: 'own' }
function fixture(hostProjectId?: string, permissions?: RuntimePermission[]) {
    const provider = {}
    const origin = { name: source.pluginName, scopeKey: source.scopeKey, version: '1', active: () => true }
    recordProviderOrigin(provider, { ...origin, runtimePermissions: snapshotRuntimePermissions(permissions) })
    const owner = pluginCallerOwner(provider, source)!
    const invoke = <T>(run: () => T) =>
        withPluginCaller(source, actor, run, undefined, owner, {
            key: 'code_review.workspace',
            operation: 'view.data.read',
            features: [],
            isDraft: false,
            restricted: false,
            context: {
                ...actor,
                hostType: 'agent',
                hostId: 'assistant',
                slots: [],
                runtimeScope: hostProjectId
                    ? {
                          projectId: hostProjectId,
                          conversationId: null,
                          dataScopeKey: hostProjectId,
                          workspaceFiles: { catalog: 'projects', scopeId: hostProjectId }
                      }
                    : undefined
            }
        })
    const catalog = {
        list: jest.fn().mockResolvedValue({}),
        bindings: jest.fn(),
        binding: jest.fn(),
        configure: jest.fn()
    }
    const CapabilityMethod = capabilityMethodFor(ProjectPipelineCatalogRuntimeCapability)
    @RuntimeCapabilityProvider(ProjectPipelineCatalogRuntimeCapability)
    class Catalog {
        @CapabilityMethod({ access: 'read', maxArgs: 2 })
        list(...args: unknown[]) {
            return catalog.list(...args)
        }
        @CapabilityMethod({ access: 'read' })
        bindings() {
            return catalog.bindings()
        }
        binding() {
            return catalog.binding()
        }
        @CapabilityMethod({ access: 'write', maxArgs: 2 })
        configure(...args: unknown[]) {
            return catalog.configure(...args)
        }
        internalQuery() {
            throw new Error('internal')
        }
    }
    const root = new DefaultRuntimeCapabilityRegistry().register(ProjectPipelineCatalogRuntimeCapability, new Catalog())
    return {
        root,
        invoke,
        catalog,
        provider,
        source,
        views: new ScopedViewRuntimeFactory(root, hostCapabilityBindings())
    }
}

describe('project capability bindings', () => {
    it('resolves duplicate SDK keys by id, blocks writes and denies mismatched actors', async () => {
        const { invoke, views, catalog } = fixture()
        await invoke(async () => {
            const { capabilities } = views.create()
            const api = capabilities.require({ ...ProjectPipelineCatalogRuntimeCapability })
            expect(capabilities.get(ProjectPipelineCatalogRuntimeCapability.id)).toBe(api)
            expect('register' in capabilities).toBe(false)
            expect(Object.isFrozen(api)).toBe(true)
            expect(capabilities.get(ProjectPipelineCommandsRuntimeCapability)).toBeUndefined()
            await api.list(context)
            for (const changed of [{ userId: 'other' }, { tenantId: 'other' }, { organizationId: 'other' }]) {
                expect(() => api.list({ ...context, actor: { ...actor, ...changed } })).toThrow()
            }
            expect(() => Reflect.apply(api.configure, api, [])).toThrow()
            expect(catalog.configure).not.toHaveBeenCalled()
            expect(catalog.list).toHaveBeenCalledTimes(1)
        })
    })
    it('restricts methods, strips host-only arguments and rejects unannotated methods', async () => {
        const { invoke, views, root, catalog } = fixture()
        const injected = new ScopedViewRuntimeFactory(root, hostCapabilityBindings()).registry()
        await invoke(async () => {
            const view = views.create().capabilities.require(ProjectPipelineCatalogRuntimeCapability)
            expect('bindings' in view).toBe(true)
            expect('binding' in view).toBe(false)
            const extra = jest.fn()
            const input = Object.defineProperty({ ...context }, 'extra', { enumerable: true, get: extra })
            await Reflect.apply(view.list, view, [input, {}, true])
            expect(extra).not.toHaveBeenCalled()
            expect(catalog.list).toHaveBeenCalledWith(context, {})
            const api = injected.require(ProjectPipelineCatalogRuntimeCapability)
            expect('bindings' in api).toBe(true)
            expect('binding' in api).toBe(false)
            expect('internalQuery' in api).toBe(false)
            expect(() => Reflect.apply(api.configure, api, [context, {}, true])).toThrow()
            expect(catalog.configure).not.toHaveBeenCalled()
        })
    })
    it('never falls back to a bare access implementation', () => {
        const { invoke, views, root } = fixture()
        root.register(ProjectAccessRuntimeCapability.id, { listReadable: jest.fn() })
        invoke(() => expect(() => views.create().capabilities.get(ProjectAccessRuntimeCapability)).toThrow())
        const injected = new ScopedViewRuntimeFactory(root, hostCapabilityBindings()).registry()
        expect(() => injected.register('other', {})).toThrow()
        invoke(() => expect(() => injected.require(ProjectAccessRuntimeCapability)).toThrow())
    })
    it('does not accept an access provider backed by SDK metadata alone', () => {
        @RuntimeCapabilityProvider(ProjectAccessRuntimeCapability)
        class FakeAccess {
            listReadable() {
                return []
            }
        }
        const { invoke, views, root } = fixture()
        root.register(ProjectAccessRuntimeCapability.id, new FakeAccess())
        invoke(() =>
            expect(() => views.create().capabilities.get(ProjectAccessRuntimeCapability)).toThrow(
                expect.objectContaining({ status: 403 })
            )
        )
    })
    it('cannot reuse view methods after return or inside another invocation of the same provider', () => {
        const { invoke, views } = fixture()
        const list = invoke(() => views.create().capabilities.require(ProjectPipelineCatalogRuntimeCapability).list)
        expect(() => list(context)).toThrow()
        invoke(() => expect(() => list(context)).toThrow())
    })
    it('limits the injected API to SDK methods and rechecks the lease at invocation', () => {
        const { invoke, root, catalog } = fixture()
        const injected = new ScopedViewRuntimeFactory(root, hostCapabilityBindings()).registry()
        const retained = invoke(() => injected.require(ProjectPipelineCatalogRuntimeCapability))
        expect('internalQuery' in retained).toBe(false)
        expect(() => retained.list(context)).toThrow()
        expect(catalog.list).not.toHaveBeenCalled()
    })
    it('reserves all project operations even before a new provider has an approved surface', () => {
        const { root, invoke, views } = fixture()
        const future = createRuntimeCapability<{ read(): string }>('platform.project.future')
        const declare = capabilityMethodFor(future)
        @RuntimeCapabilityProvider(future)
        class Future {
            @declare({ access: 'read' })
            read() {
                return 'host'
            }
        }
        root.register(future, new Future())
        expect(root.require(future).read()).toBe('host')
        const injected = new ScopedViewRuntimeFactory(root, hostCapabilityBindings()).registry()
        invoke(() => {
            for (const reader of [views.create().capabilities, injected]) expect(reader.get(future)).toBeUndefined()
        })
    })

    it('allows an assistant Project directory to span the resource Project only with assistantProjects permission', async () => {
        const permission: RuntimePermission = {
            type: 'runtime',
            capability: ProjectAccessRuntimeCapability.id,
            operations: ['listReadable', 'assertEdit'],
            assistantProjects: true
        }
        const f = fixture('current', [permission])
        const list = jest.fn().mockResolvedValue([])
        const edit = jest.fn()
        const access = capabilityMethodFor(ProjectAccessRuntimeCapability)
        @RuntimeCapabilityProvider(ProjectAccessRuntimeCapability)
        class Access {
            @access({ access: 'read', resource: ['describe', 'read', 'write', 'session'] })
            listReadable(input: unknown) {
                return list(input)
            }
            @access({ access: 'write', resource: ['write', 'session'] })
            assertEdit(input: unknown) {
                return edit(input)
            }
            assertManage(): Promise<never> {
                return Promise.reject(new Error('unexpected management access'))
            }
            assertAssistant(): Promise<never> {
                return Promise.reject(new Error('unexpected assistant access'))
            }
        }
        f.root.register(ProjectAccessRuntimeCapability.id, new Access())
        const providers = { getSource: () => f.source }
        await f.invoke(() =>
            ScopedViewRuntimeFactory.forProvider(
                f.views,
                providers,
                f.provider,
                { projectId: 'current', operation: 'read', path: 'project-picker', resourceId: 'project-picker' },
                (runtime) =>
                    runtime!.require(ProjectAccessRuntimeCapability).listReadable({ actor, projectIds: ['sibling'] })
            )
        )
        expect(list).toHaveBeenCalledWith({
            actor,
            projectIds: ['sibling'],
            filter: { assistantId: 'assistant' }
        })

        const ordinary = fixture('current', [
            { type: 'runtime', capability: ProjectAccessRuntimeCapability.id, operations: ['listReadable'] }
        ])
        ordinary.root.register(ProjectAccessRuntimeCapability.id, new Access())
        await expect(
            ordinary.invoke(() =>
                ScopedViewRuntimeFactory.forProvider(
                    ordinary.views,
                    { getSource: () => ordinary.source },
                    ordinary.provider,
                    { projectId: 'current', operation: 'read', path: 'project-picker', resourceId: 'project-picker' },
                    (runtime) => runtime!.require(ProjectAccessRuntimeCapability).listReadable({ actor })
                )
            )
        ).rejects.toThrow(ForbiddenException)
        expect(list).toHaveBeenCalledTimes(1)
        expect(edit).not.toHaveBeenCalled()
    })

    it('allows a user Project directory to span the resource Project without injecting an Assistant binding', async () => {
        const permission: RuntimePermission = {
            type: 'runtime',
            capability: ProjectAccessRuntimeCapability.id,
            operations: ['listReadable', 'assertEdit'],
            projectDirectory: true
        }
        const f = fixture('current', [permission])
        const list = jest.fn().mockResolvedValue([])
        const access = capabilityMethodFor(ProjectAccessRuntimeCapability)
        @RuntimeCapabilityProvider(ProjectAccessRuntimeCapability)
        class Access {
            @access({ access: 'read', resource: ['describe', 'read', 'write', 'session'] })
            listReadable(input: unknown) {
                return list(input)
            }
            @access({ access: 'write', resource: ['write', 'session'] })
            async assertEdit(input: unknown): Promise<any> {
                return input
            }
            assertManage(): Promise<never> {
                return Promise.reject(new Error('unexpected management access'))
            }
            assertAssistant(): Promise<never> {
                return Promise.reject(new Error('unexpected assistant access'))
            }
        }
        f.root.register(ProjectAccessRuntimeCapability.id, new Access())
        const providers = { getSource: () => f.source }
        await f.invoke(() =>
            ScopedViewRuntimeFactory.forProvider(
                f.views,
                providers,
                f.provider,
                { projectId: 'current', operation: 'read', path: 'project-picker', resourceId: 'project-picker' },
                (runtime) =>
                    runtime!.require(ProjectAccessRuntimeCapability).listReadable({ actor, projectIds: ['sibling'] })
            )
        )
        expect(list).toHaveBeenCalledWith({ actor, projectIds: ['sibling'] })
    })

    it('allows a project-delegated session to read the user Project directory when explicitly granted', async () => {
        const permission: RuntimePermission = {
            type: 'runtime',
            capability: ProjectAccessRuntimeCapability.id,
            operations: ['listReadable', 'assertEdit'],
            projectDirectory: true
        }
        const f = fixture('current', [permission])
        const list = jest.fn().mockResolvedValue([])
        const access = capabilityMethodFor(ProjectAccessRuntimeCapability)
        @RuntimeCapabilityProvider(ProjectAccessRuntimeCapability)
        class Access {
            @access({ access: 'read', resource: ['describe', 'read', 'write', 'session'] })
            listReadable(input: unknown) {
                return list(input)
            }
            @access({ access: 'write', resource: ['write', 'session'] })
            async assertEdit(input: unknown): Promise<any> {
                return input
            }
            assertManage(): Promise<never> {
                return Promise.reject(new Error('unexpected management access'))
            }
            assertAssistant(): Promise<never> {
                return Promise.reject(new Error('unexpected assistant access'))
            }
        }
        f.root.register(ProjectAccessRuntimeCapability.id, new Access())
        const principal = jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue({
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
            grantSource: { kind: 'project', projectId: 'current' }
        } as never)
        try {
            await f.invoke(() =>
                f.views.create().capabilities.require(ProjectAccessRuntimeCapability).listReadable({ actor })
            )
            expect(list).toHaveBeenCalledWith({ actor })
        } finally {
            principal.mockRestore()
        }
    })
})

describe('portfolio view binding', () => {
    const projectId = '00000000-0000-4000-8000-000000000001'
    const interactive: IApiPrincipal = {
        id: actor.userId,
        tenantId: actor.tenantId,
        type: UserType.USER,
        principalType: 'client_secret',
        clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
        requestedUserId: actor.userId,
        requestedOrganizationId: actor.organizationId,
        resourceScope: { kind: 'assistant', xpertId: 'assistant' },
        grantSource: { kind: 'assistant' }
    }

    afterEach(() => {
        jest.restoreAllMocks()
    })
    function session() {
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(actor.userId)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(actor.tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(actor.organizationId)
        const granted = jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        const principal = jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        return { granted, principal }
    }

    function report(hostProjectId?: string) {
        const { root, views, invoke } = fixture(hostProjectId)
        const read = jest.fn()
        const method = capabilityMethodFor(ProjectPipelinePortfolioRuntimeCapability)
        @RuntimeCapabilityProvider(ProjectPipelinePortfolioRuntimeCapability)
        class Report {
            @method({ access: 'read', maxArgs: 2, permissions: [AIPermissionsEnum.XPERT_PROJECT_VIEW] })
            read(...args: unknown[]) {
                return read(...args)
            }
        }
        root.register(ProjectPipelinePortfolioRuntimeCapability.id, new Report())
        const { granted, principal } = session()
        const call = (a = actor, ids = [projectId]) =>
            invoke(() =>
                views
                    .create()
                    .capabilities.require(ProjectPipelinePortfolioRuntimeCapability)
                    .read(a, {
                        projectIds: ids,
                        window: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-02T00:00:00.000Z' }
                    })
            )
        return { call, read, granted, principal }
    }
    it('intersects a registered plugin grant and live user permission on the actual portfolio service', async () => {
        const key = ProjectPipelinePortfolioRuntimeCapability
        const grant = { type: 'runtime' as const, capability: key.id, operations: ['read'] }
        const transaction = jest.fn().mockResolvedValue({})
        const service = Object.create(ProjectPipelinePortfolioService.prototype, {
            instances: { value: { manager: { transaction } } }
        })
        const rolePermission = { permission: AIPermissionsEnum.XPERT_PROJECT_VIEW, enabled: true }
        const request = Object.assign(new IncomingMessage(new Socket()), {
            user: { ...interactive, role: { rolePermissions: [rolePermission] } },
            headers: { 'organization-id': actor.organizationId, 'x-scope-level': 'organization' }
        })
        await als.run(new RequestContext(request, new ServerResponse(request), 'test'), async () => {
            for (const permissions of [
                [],
                [{ ...grant, capability: key.id + '.other' }],
                [{ ...grant, operations: ['write'] }]
            ]) {
                const { root, invoke, views } = fixture(undefined, permissions)
                root.register(key.id, service)
                invoke(() => expect(views.create().capabilities.get(key)).toBeUndefined())
            }
            const { root, invoke, views } = fixture(undefined, [grant])
            root.register(key.id, service)
            await invoke(async () => {
                const api = views.create().capabilities.require(key)
                const read = () =>
                    api.read(actor, {
                        projectIds: [projectId],
                        window: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-02T00:00:00.000Z' }
                    })
                rolePermission.enabled = false
                expect(read).toThrow(expect.objectContaining({ status: 403 }))
                expect(transaction).not.toHaveBeenCalled()
                rolePermission.enabled = true
                await read()
                rolePermission.enabled = false
                expect(read).toThrow(expect.objectContaining({ status: 403 }))
                expect(transaction).toHaveBeenCalledTimes(1)
            })
        })
    })

    it('supplies a fresh trusted actor and validates the whole selection before reading', () => {
        const { call, read } = report()
        for (const field of ['userId', 'tenantId', 'organizationId'])
            expect(() => call({ ...actor, [field]: 'other' })).toThrow()
        expect(() => call(actor, [])).toThrow()
        expect(() => call(actor, Array(2).fill(projectId))).toThrow()
        expect(read).not.toHaveBeenCalled()
        call()
        expect(read.mock.calls[0][0]).toEqual(actor)
        expect(read.mock.calls[0][0]).not.toBe(actor)
    })
    it('reads through a workbench user session only with project reporting permission', () => {
        const { call, read, granted, principal } = report()
        principal.mockReturnValue(interactive)
        granted.mockReturnValueOnce(false)
        expect(() => call()).toThrow()
        expect(read).not.toHaveBeenCalled()
        call()
        expect(read).toHaveBeenCalledWith(actor, expect.objectContaining({ projectIds: [projectId] }))
    })

    it('intersects the View host scope with the current grant on every call', () => {
        const { call, read, principal } = report(projectId)
        const other = '12345678-1234-4234-9234-123456789abc'
        expect(() => call(actor, [other])).toThrow()
        principal.mockReturnValue(interactive)
        expect(() => call(actor, [projectId, other])).toThrow()
        principal.mockReturnValue({ ...interactive, grantSource: { kind: 'project', projectId: other } })
        expect(() => call()).toThrow()
        expect(read).not.toHaveBeenCalled()
        principal.mockReturnValue(interactive)
        call()
        expect(read).toHaveBeenCalledTimes(1)
    })

    it('never reuses a previous caller identity when the request context changes', () => {
        const { call, read, principal } = report()
        principal.mockReturnValue(interactive)
        call()
        jest.mocked(RequestContext.currentUserId).mockReturnValueOnce('other')
        expect(() => call()).toThrow()
        jest.mocked(RequestContext.currentTenantId).mockReturnValueOnce('other')
        expect(() => call()).toThrow()
        jest.mocked(RequestContext.getOrganizationId).mockReturnValueOnce('other')
        expect(() => call()).toThrow()
        expect(read).toHaveBeenCalledTimes(1)
    })

    it('narrows project discovery and single-project calls only for a project-delegated session', async () => {
        const { invoke, views, root, catalog } = fixture()
        const list = jest.fn().mockResolvedValue([])
        const assert = jest.fn()
        const access = capabilityMethodFor(ProjectAccessRuntimeCapability)
        @RuntimeCapabilityProvider(ProjectAccessRuntimeCapability)
        class Access {
            assertEdit(): never {
                throw new Error('unexpected edit')
            }
            assertManage(): never {
                throw new Error('unexpected management access')
            }
            @access({ access: 'read' })
            listReadable(input: unknown) {
                return list(input)
            }
            @access({ access: 'read' })
            assertAssistant(input: unknown) {
                return assert(input)
            }
        }
        root.register(ProjectAccessRuntimeCapability.id, new Access())
        const principal = jest.spyOn(RequestContext, 'currentApiPrincipal')
        principal.mockReturnValue({ ...interactive, grantSource: { kind: 'project', projectId } })
        await invoke(async () => {
            const capabilities = views.create().capabilities
            const api = capabilities.require(ProjectAccessRuntimeCapability)
            await api.listReadable({ actor })
            await api.listReadable({ actor, projectIds: [projectId, 'other'] })
            await api.listReadable({ actor, projectIds: ['other'] })
            await api.listReadable({ actor, projectIds: [] })
            expect(list.mock.calls.map(([input]) => input.projectIds)).toEqual([[projectId], [projectId], [], []])
            expect(() => api.assertAssistant({ actor, projectId: 'other', assistantId: 'assistant' })).toThrow()
            expect(assert).not.toHaveBeenCalled()
            const pipelines = capabilities.require(ProjectPipelineCatalogRuntimeCapability)
            expect(() => pipelines.list({ actor, projectId: 'other' })).toThrow()
            expect(catalog.list).not.toHaveBeenCalled()
            await pipelines.list({ actor, projectId })
            expect(catalog.list).toHaveBeenCalledWith({ actor, projectId })
        })
        principal.mockReturnValue(interactive)
        await invoke(() => views.create().capabilities.require(ProjectAccessRuntimeCapability).listReadable({ actor }))
        expect(list).toHaveBeenLastCalledWith({ actor })
    })

    it('keeps a project grant within the original project', () => {
        const { call, read, principal } = report()
        principal.mockReturnValue({ ...interactive, grantSource: { kind: 'project', projectId } })
        expect(() => call(actor, [projectId, '12345678-1234-4234-9234-123456789abc'])).toThrow()
        expect(read).not.toHaveBeenCalled()
        call()
        expect(read).toHaveBeenCalledTimes(1)
    })

    it.each<Partial<IApiPrincipal>>([
        { clientSecretBindingType: SecretTokenBindingType.PUBLIC_XPERT },
        { clientSecretBindingType: SecretTokenBindingType.ENTERPRISE_XPERT },
        { clientSecretBindingType: SecretTokenBindingType.USER_CONVERSATION },
        { clientSecretBindingType: SecretTokenBindingType.API_KEY },
        { type: UserType.COMMUNICATION },
        { id: 'other' },
        { requestedUserId: 'other' },
        { tenantId: 'other' },
        { requestedOrganizationId: 'other' },
        { resourceScope: undefined },
        { resourceScope: { kind: 'assistant', xpertId: 'other' } },
        { grantSource: null },
        { grantSource: { kind: 'conversation', conversationId: 'conversation', requesterXpertId: 'requester' } }
    ])('rejects credentials outside the interactive report scope %j', (change) => {
        const { call, read, principal } = report()
        principal.mockReturnValue({ ...interactive, ...change })
        expect(() => call()).toThrow()
        expect(read).not.toHaveBeenCalled()
    })
})

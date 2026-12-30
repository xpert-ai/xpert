import { PolicyController, invoked } from './public-project-policy.test-fixture'
import { createAgentHost, publicReportView } from './visitor-workbench.test-fixture'
import { pluginReadKey } from '../authorization/project-plugin-reads'
import { library, reports } from '../authorization/project-plugin-reads.test-fixture'
// Real Passport strategy, route guard, permission interceptor and View service.
// The project lookup and provider are fixtures. Both Views use the same authenticated project.
import { PublicSessionService } from '../authorization/public-session/public-session.service'
import { PublicSessionRateLimitService } from '../authorization/public-session/public-session-rate-limit.service'
import { ProjectSessionController } from '../xpert-project/project-session.controller'
import { XpertProjectAccessService } from '../xpert-project/services/project-access.service'
import { XpertProjectFeatureGuard } from '../xpert-project/guards/project-feature.guard'
import { ChatAppController } from '../xpert/chat-app/chat-app.controller'
import { XpertService } from '../xpert/xpert.service'
import { createHash } from 'node:crypto'
import { getRepositoryToken } from '@nestjs/typeorm'
import { configuration } from '../xpert-project/views/project-views'
import { PROJECT_CONFIGURATION_ACTIONS, PROJECT_CONFIGURATION_PROVIDER } from '@xpert-ai/contracts'
import { projectViewRead, projectDocumentRead } from '../xpert-project/services/project-view-read-access'
import { XpertProjectController } from '../xpert-project/project.controller'
import { XpertProjectService } from '../xpert-project/project.service'
import { resolveProjectViewAccess } from '../view-extension/hosts/project-view-access'
import { ProjectPolicy, projectReadScope, authorizedVisitorAccess } from '../authorization/project.policy'
import { AssistantPolicy } from '../authorization/assistant.policy'
import { projectOverviewAction, viewActions } from '../xpert-project/services/project-action.policy'
import { AssistantOperations } from '../authorization/assistant-operations'
import { Module, INestApplication } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { CqrsModule, QueryHandler } from '@nestjs/cqrs'
import { ResolvePublicProjectQuery } from '../xpert-project/queries/index'
import {
    PublicPluginViews,
    AuthorizationModule,
    AuthorizationService,
    type PolicyScope,
    Feature,
    UserService,
    ViewOperations,
    type ViewHostDefinitionContract
} from '@xpert-ai/server-core'
import { DataSource } from 'typeorm'
import { ResolveClientSecretPrincipalHandler } from './queries/handlers/resolve-client-secret-principal.handler'
import { Test } from '@nestjs/testing'
import { AIPermissionsEnum, SecretTokenBindingType, UserType, XpertExtensionViewManifest } from '@xpert-ai/contracts'
import { RequestContext, RequestContextMiddleware, SYSTEM_GLOBAL_SCOPE } from '@xpert-ai/plugin-sdk'
import passport from 'passport'
import { RequestContextMiddleware as LegacyContext } from '../../../server/src/core/context/request-context.middleware'
import { SecretTokenService } from '../../../server/src/secret-token/secret-token.service'
import { ApiKeyService } from '../../../server/src/api-key/api-key.service'
import { SecretTokenStrategy } from '../../../server/src/secret-token/secret-token.strategy'
import { EndpointPermissionInterceptor } from '../../../server/src/shared/guards/endpoint-permission.interceptor'
import { ViewExtensionController } from '../../../server/src/view-extension/view-extension.controller'
import { ViewExtensionPermissionService } from '../../../server/src/view-extension/view-extension.permission.service'
import { ViewExtensionService } from '../../../server/src/view-extension/view-extension.service'

describe('PUBLIC resource and operation boundary', () => {
    let app: INestApplication, origin: string
    const linked = jest.fn()
    const denied = new Set<string>()
    // Keep the protocol actions allowed, and narrow individual domain actions independently.
    class TestPolicies {
        async load(scope: PolicyScope) {
            const actions = [
                ...Object.values(ViewOperations),
                projectOverviewAction,
                'conversation.read',
                AssistantOperations.Chat,
                ...viewActions,
                ...[library, reports].flatMap((view) => [
                    pluginReadKey(view),
                    ...Array.from(view.actions.keys(), (key) => pluginReadKey(view, key))
                ])
            ]
            return {
                ...scope,
                rules: [
                    ...actions.map((action) => ({ action, effect: 'allow' })),
                    ...Array.from(denied, (action) => ({ action, effect: 'deny' }))
                ]
            }
        }
    }
    const viewKey = 'platform.project-tasks__timeline'
    const project = '/project/alpha'
    const view = project + '/views/' + viewKey
    const grant = {
        tenantId: 'tenant',
        organizationId: 'org',
        projectId: 'alpha'
    }
    const conversations = jest.fn((id: string) => projectReadScope(id, 'conversation.read'))
    const transcript = jest.fn((id: string) => projectReadScope(id, 'conversation.read'))
    const getOverviewSummary = jest.fn().mockResolvedValue({ project: { id: 'alpha' } })
    const execute = jest.fn()
    const privateRead = jest.fn()
    const readData = jest.fn()
    const provider = {
        supports: jest.fn(() => true),
        getViewManifests: jest.fn(),
        getViewData: readData,
        executeViewAction: jest.fn(),
        getRemoteComponentEntry: jest.fn(async () => ({ html: '<main>Timeline</main>' }))
    }
    const findPublicProject = jest.fn()
    const row = { ...grant, ownerId: 'owner' }
    const source = jest.fn()
    const fileView = { slot: 'project.files', viewKey: 'platform.workspace-files__files' }
    const fileUrl = project + '/views/' + fileView.viewKey
    const manifest: XpertExtensionViewManifest = {
        key: 'timeline',
        hostType: 'project',
        title: { en_US: 'Tasks' },
        slot: 'task.management',
        source: { provider: 'platform.project-tasks' },
        permissions: [AIPermissionsEnum.XPERT_PROJECT_VIEW],
        dataSource: { mode: 'platform' },
        view: {
            type: 'remote_component',
            runtime: 'react',
            protocolVersion: 1,
            component: { isolation: 'iframe', entry: 'timeline' },
            dataSource: { mode: 'platform' },
            actions: [{ key: 'write', label: { en_US: 'Save' }, actionType: 'invoke' }]
        },
        actions: [{ key: 'write', label: { en_US: 'Save' }, actionType: 'invoke' }],
        clientCommands: [{ key: 'workbench.navigation.open', label: { en_US: 'Open' } }]
    }
    const store = new SecretTokenService({} as never)
    const persist = jest.spyOn(store, 'create').mockResolvedValue({} as never)
    const tokens = { findBySecret: jest.fn(), createHashed: store.createHashed.bind(store) }
    const users = { findOneByIdWithinTenant: jest.fn(), ensureCommunicationUser: jest.fn() }
    const findPublicChatAppXpert = jest.fn()
    const publication = {
        select: jest.fn().mockReturnThis(),
        from: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getRawOne: jest.fn()
    }
    const request = (path: string, method = 'GET', headers: Record<string, string> = {}) =>
        fetch(origin + path, { method, headers: { authorization: 'Bearer cs-x-project', ...headers } })

    const invoke = (url: string, input: object) =>
        fetch(origin + url, {
            method: 'POST',
            headers: { authorization: 'Bearer cs-x-project', 'content-type': 'application/json' },
            body: JSON.stringify({ input })
        })

    beforeAll(async () => {
        @QueryHandler(ResolvePublicProjectQuery)
        class TestGrantHandler {
            execute(query: ResolvePublicProjectQuery) {
                return execute(query)
            }
        }
        const host: ViewHostDefinitionContract = {
            hostType: 'project',
            slots: [
                { key: 'task.management', mode: 'sections' },
                { key: configuration.slot, mode: 'sections' },
                { key: library.slot, mode: 'sections' },
                { key: fileView.slot, mode: 'sections' }
            ],
            resolve: privateRead,
            canRead: privateRead,
            resolveViewAccess: (context, authorization) =>
                resolveProjectViewAccess(context, authorization, findPublicProject, module.get(AuthorizationService))
        }
        const registry = {
            get: () => provider,
            getSource: source,
            listEntries: () =>
                source()?.kind === 'plugin'
                    ? [
                          {
                              providerKey:
                                  source().pluginName === reports.systemPlugin ? 'reports.views' : 'spaces.views',
                              provider
                          }
                      ]
                    : [
                          { providerKey: 'platform.project-tasks', provider },
                          { providerKey: 'platform.workspace-files', provider },
                          { providerKey: PROJECT_CONFIGURATION_PROVIDER, provider },
                          { providerKey: 'private', provider: { supports: privateRead } }
                      ]
        }
        let agent: ViewHostDefinitionContract
        const hosts = { get: (kind: string) => (kind === 'agent' ? agent : host) }
        const catalog = new PublicPluginViews(registry as never, hosts as never)
        @Module({ providers: [{ provide: PublicPluginViews, useValue: catalog }], exports: [PublicPluginViews] })
        class PluginViewsModule {}
        const service = new ViewExtensionService(
            registry as never,
            hosts as never,
            new ViewExtensionPermissionService(),
            { getOrSetViewData: privateRead, getOrSetSlotViews: privateRead } as never
        )
        const module = await Test.createTestingModule({
            imports: [
                AuthorizationModule.forRoot([ProjectPolicy, AssistantPolicy], {
                    source: TestPolicies,
                    imports: [PluginViewsModule]
                }),
                CqrsModule.forRoot()
            ],
            controllers: [
                ViewExtensionController,
                PolicyController,
                XpertProjectController,
                ProjectSessionController,
                ChatAppController
            ],
            providers: [
                PublicSessionService,
                {
                    provide: PublicSessionRateLimitService,
                    useValue: { assertIpAllowed: jest.fn(), assertResourceAllowed: jest.fn() }
                },
                { provide: XpertProjectFeatureGuard, useValue: { isEnabled: () => true } },
                { provide: XpertProjectAccessService, useValue: { findPublicProject } },
                { provide: XpertService, useValue: { findPublicChatAppXpert } },
                {
                    provide: XpertProjectService,
                    useValue: {
                        getOverviewSummary,
                        conversations,
                        transcript,
                        findAllMy: privateRead,
                        assertProjectAccess: privateRead,
                        update: privateRead
                    }
                },
                { provide: getRepositoryToken(Feature), useValue: { findOne: async () => null } },
                { provide: ViewExtensionService, useValue: service },
                SecretTokenStrategy,
                ResolveClientSecretPrincipalHandler,
                TestGrantHandler,
                { provide: SecretTokenService, useValue: tokens },
                { provide: ApiKeyService, useValue: {} },
                { provide: UserService, useValue: users },
                { provide: DataSource, useValue: { createQueryBuilder: () => publication } }
            ]
        })
            .useMocker(() => ({}))
            .compile()
        agent = await createAgentHost(module.get(AuthorizationService), catalog, linked, grant)
        app = module.createNestApplication({ logger: false })
        const sdk = new RequestContextMiddleware(),
            legacy = new LegacyContext()
        app.use(sdk.use.bind(sdk))
        app.use(legacy.use.bind(legacy))
        app.useGlobalInterceptors(new EndpointPermissionInterceptor(module.get(Reflector)))
        await app.listen(0, '127.0.0.1')
        origin = await app.getUrl()
    })
    afterAll(async () => {
        await app?.close()
        passport.unuse('client-secret')
    })
    beforeEach(() => {
        jest.clearAllMocks()
        denied.clear()
        tokens.findBySecret.mockResolvedValue({
            id: 'secret',
            type: SecretTokenBindingType.PUBLIC,
            entityId: 'alpha',
            createdById: 'visitor',
            tenantId: 'tenant',
            organizationId: 'org',
            validUntil: new Date(Date.now() + 60000)
        })
        users.findOneByIdWithinTenant.mockResolvedValue({
            id: 'visitor',
            tenantId: 'tenant',
            type: UserType.COMMUNICATION
        })
        execute.mockResolvedValue(grant)
        findPublicProject.mockResolvedValue(row)
        source.mockReturnValue({ kind: 'builtin' })
        provider.executeViewAction.mockResolvedValue({ success: true, data: ['visible'] })
        provider.getViewManifests.mockReturnValue([manifest, { ...manifest, key: 'private' }])
        readData.mockResolvedValue({ items: [{ title: 'Public task' }] })
    })
    afterEach(() => {
        expect(privateRead).not.toHaveBeenCalled()
        expect(invoked).not.toHaveBeenCalled()
    })

    it('redeems both issued secrets only for their original resource kind, even with identical IDs', async () => {
        const id = '00000000-0000-4000-8000-000000000009'
        const scope = { tenantId: 'tenant', organizationId: 'org' }
        findPublicProject.mockResolvedValue({ ...scope, projectId: id, ownerId: 'owner' })
        findPublicChatAppXpert.mockResolvedValue({ ...scope, id })
        execute.mockResolvedValue({ ...scope, projectId: id })
        publication.getRawOne.mockResolvedValue({ id })
        const visitor = { tenantId: 'tenant', type: UserType.COMMUNICATION }
        users.ensureCommunicationUser.mockImplementation(async ({ thirdPartyId }) => ({ ...visitor, id: thirdPartyId }))
        users.findOneByIdWithinTenant.mockImplementation(async (id) => ({ ...visitor, id }))
        const issue = async (path: string) => {
            const result = await fetch(origin + '/' + id + '/' + path, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: '{}'
            })
            expect(result.status).toBe(201)
            const { client_secret } = await result.json()
            return { authorization: 'Bearer ' + client_secret }
        }
        const projectHeaders = await issue('session')
        const assistantHeaders = await issue('chatkit-session')
        expect(persist).toHaveBeenCalledTimes(2)
        tokens.findBySecret.mockImplementation(async (secret: string) => {
            const digest = 'sha256:' + createHash('sha256').update(secret).digest('hex')
            const record = persist.mock.calls.find(([token]) => token.token === digest)?.[0]
            return record && { ...record, id: 'credential-' + record.type }
        })
        const overview = '/overview?projectId=' + id
        expect((await request(overview, 'GET', projectHeaders)).status).toBe(200)
        expect(getOverviewSummary).toHaveBeenCalledWith(id, scope.tenantId, scope.organizationId)
        expect((await request('/policy/chat', 'POST', projectHeaders)).status).toBe(403)
        expect(await (await request('/policy/chat', 'POST', assistantHeaders)).json()).toEqual({
            kind: 'assistant',
            xpertId: id
        })
        expect((await request(overview, 'GET', assistantHeaders)).status).toBe(403)
        execute.mockResolvedValue(null)
        expect((await request(overview, 'GET', projectHeaders)).status).toBe(401)
        expect((await request('/policy/chat', 'POST', assistantHeaders)).status).toBe(201)
        publication.getRawOne.mockResolvedValue(null)
        expect((await request('/policy/chat', 'POST', assistantHeaders)).status).toBe(401)
    })

    it('uses the member overview route with a scoped summary and rechecks visibility on every request', async () => {
        const response = await request('/overview?projectId=alpha')
        expect(response.status).toBe(200)
        expect(response.headers.get('cache-control')).toBe('no-store')
        expect(await response.json()).toEqual({ project: { id: 'alpha' } })
        expect(getOverviewSummary).toHaveBeenCalledWith('alpha', 'tenant', 'org')
        execute.mockResolvedValueOnce(null)
        expect((await request('/overview?projectId=alpha')).status).toBe(401)
        expect(getOverviewSummary).toHaveBeenCalledTimes(1)
    })

    it('never falls back to the catalog, another project, member detail or write handlers', async () => {
        for (const path of [
            '/overview',
            '/overview?projectId=beta',
            '/overview?projectId=alpha&projectId=beta',
            '/overview?projectId=alpha&relations=members',
            '/my',
            '/alpha',
            '/alpha/export'
        ]) {
            expect((await request(path)).status).toBe(403)
        }
        expect((await request('/alpha', 'PUT')).status).toBe(403)
        expect((await request('/alpha/archive', 'POST')).status).toBe(403)
        expect(getOverviewSummary).not.toHaveBeenCalled()
    })

    it('binds project list and history reads to the same project grant, including direct URLs and revocation', async () => {
        const chat = 'cebf6717-64bd-48e0-8a13-75e89abc0001'
        const list = '/alpha/conversations'
        const detail = list + '/' + chat + '/messages'
        for (const route of [list, detail]) {
            const response = await request(route)
            expect(response.status).toBe(200)
            expect(response.headers.get('cache-control')).toBe('no-store')
            expect(await response.json()).toEqual({ projectId: 'alpha', tenantId: 'tenant', organizationId: 'org' })
            expect((await request(route + '?relations=executions')).status).toBe(403)
            expect((await request(route.replace('alpha', 'other'))).status).toBe(403)
        }
        expect((await request(list + '/invalid/messages')).status).toBe(400)
        expect(conversations).toHaveBeenCalledTimes(1)
        expect(transcript).toHaveBeenCalledWith('alpha', chat)
        execute.mockResolvedValueOnce(null)
        expect((await request(detail)).status).toBe(401)
        denied.add('conversation.read')
        expect((await request(detail)).status).toBe(403)
        expect((await request(list)).status).toBe(403)
        expect(transcript).toHaveBeenCalledTimes(1)
    })
    it('authorizes another plugin in the same slot with independent, revocable document reads', async () => {
        const url = project + '/views/' + reports.viewKey
        const preview = url + '/actions/report.preview'
        const summary = async () => {
            getOverviewSummary.mockImplementationOnce(() =>
                authorizedVisitorAccess(app.get(AuthorizationService), 'alpha')
            )
            return (await (await request('/overview?projectId=alpha')).json()).views
        }
        const item = { slot: reports.slot, viewKey: reports.viewKey, readActions: ['summary', 'report.preview'] }
        expect(await summary()).not.toContainEqual(item)
        source.mockReturnValue({ kind: 'plugin', scopeKey: SYSTEM_GLOBAL_SCOPE, pluginName: reports.systemPlugin })
        provider.getViewManifests.mockReturnValue([
            {
                ...manifest,
                key: 'reports.summary',
                access: { publicVisitor: 'allow' },
                slot: reports.slot,
                source: { provider: 'reports.views' },
                actions: ['summary', 'report.preview', 'extra'].map((key) => ({
                    access: reports.actions.has(key)
                        ? { publicVisitor: 'allow', resource: reports.actions.get(key) }
                        : undefined,
                    key,
                    label: { en_US: key },
                    actionType: 'invoke',
                    requiredHostAccess: 'read'
                }))
            }
        ])
        expect(await summary()).toContainEqual(item)
        expect((await request(url + '/actions/extra', 'POST')).status).toBe(403)
        expect((await invoke(preview, { itemId: 'report' })).status).toBe(403)
        const seen: string[] = []
        provider.executeViewAction.mockImplementationOnce(async () => {
            expect(() => projectDocumentRead('alpha', 'report')).toThrow()
            seen.push('summary')
            return { success: true }
        })
        expect((await invoke(url + '/actions/summary', { reportId: 'report' })).ok).toBe(true)
        provider.executeViewAction.mockImplementationOnce(async () => {
            expect(projectDocumentRead('alpha', 'report')).toMatchObject({
                systemPlugin: reports.systemPlugin,
                sourceProvider: 'reports',
                modelKey: 'reports.text'
            })
            expect(() => projectDocumentRead('alpha', 'foreign')).toThrow()
            expect(() => projectDocumentRead('other', 'report')).toThrow()
            seen.push('preview')
            return { success: true }
        })
        expect((await invoke(preview, { reportId: 'report' })).ok).toBe(true)
        expect(seen).toEqual(['summary', 'preview'])
        denied.add(pluginReadKey(reports, 'report.preview'))
        expect(await summary()).toContainEqual({ ...item, readActions: ['summary'] })
        expect((await invoke(preview, { reportId: 'report' })).status).toBe(403)
        provider.getViewManifests.mockReturnValue([])
        expect((await request(url + '/data')).status).toBe(403)
        expect((await invoke(url + '/actions/summary', {})).status).toBe(403)
    })

    it('requires the registered Spaces source, library permission and an explicit read action', async () => {
        const url = project + '/views/' + library.viewKey
        const slot = project + '/slots/' + library.slot + '/views'
        const trusted = { kind: 'plugin', scopeKey: SYSTEM_GLOBAL_SCOPE, pluginName: library.systemPlugin }
        const keys = ['page.read', 'folder.list', 'item.edit', 'document.open', 'library.sync']
        provider.getViewManifests.mockReturnValue([
            {
                ...manifest,
                key: 'spaces.workspace',
                access: { publicVisitor: 'allow' },
                slot: library.slot,
                source: { provider: 'spaces.views', plugin: library.systemPlugin },
                actions: keys.map((key) => ({
                    access: library.actions.has(key)
                        ? { publicVisitor: 'allow', resource: library.actions.get(key) }
                        : undefined,
                    key,
                    actionType: 'invoke',
                    label: { en_US: key },
                    requiredHostAccess: 'read'
                }))
            }
        ])
        for (const sourceOverride of [{ kind: 'builtin' }, { scopeKey: 'org' }, { pluginName: '' }]) {
            source.mockReturnValue({ ...trusted, ...sourceOverride })
            expect((await request(slot)).status).toBe(403)
            for (const path of ['/remote-component/entry', '/data'])
                expect((await request(url + path)).status).toBe(403)
            expect((await request(url + '/actions/page.read', 'POST')).status).toBe(403)
        }
        expect(provider.supports).not.toHaveBeenCalled()
        source.mockReturnValue({ ...trusted, pluginName: 'other' })
        expect((await request(slot)).status).toBe(403)
        expect((await request(url + '/data')).status).toBe(403)
        expect((await request(url + '/actions/page.read', 'POST')).status).toBe(403)
        source.mockReturnValue(trusted)
        getOverviewSummary.mockImplementationOnce(() => authorizedVisitorAccess(app.get(AuthorizationService), 'alpha'))
        const summary = await (await request('/overview?projectId=alpha')).json()
        expect(summary.views.find((view: { slot: string }) => view.slot === library.slot)).toEqual({
            slot: library.slot,
            viewKey: library.viewKey,
            readActions: ['page.read', 'folder.list']
        })
        const [visible] = await (await request(slot)).json()
        expect(visible.actions.map(({ key }: { key: string }) => key)).toEqual(['page.read', 'folder.list'])
        expect(visible.clientCommands).toBeUndefined()
        expect(JSON.stringify(visible)).not.toContain('publishedDocument')
        expect((await request(url + '/data')).status).toBe(200)
        expect((await request(url + '/remote-component/entry')).status).toBe(200)
        expect(readData.mock.calls[0][0].hostState).toEqual({ restricted: true })
        expect((await invoke(url + '/actions/page.read', { itemId: 'page' })).ok).toBe(true)
        expect((await request(url + '/actions/folder.list', 'POST')).ok).toBe(true)
        for (const key of [...keys.slice(2), 'item.create', 'file.upload/file', 'document.history', 'document.session'])
            expect((await request(url + '/actions/' + key, 'POST')).status).toBe(403)
        denied.add(pluginReadKey(library))
        expect((await request(url + '/actions/page.read', 'POST')).status).toBe(403)
        expect((await request(url + '/data')).status).toBe(403)
        expect(provider.executeViewAction).toHaveBeenCalledTimes(2)
    })

    it('requires fresh View and Action declarations on each request to a system plugin', async () => {
        const url = project + '/views/' + reports.viewKey
        const summary = url + '/actions/summary'
        source.mockReturnValue({ kind: 'plugin', scopeKey: SYSTEM_GLOBAL_SCOPE, pluginName: reports.systemPlugin })
        const base = { ...manifest, slot: reports.slot, key: 'reports.summary', source: { provider: 'reports.views' } }
        const allow = { publicVisitor: 'allow' }
        const action = {
            key: 'summary',
            label: { en_US: 'Read' },
            actionType: 'invoke',
            requiredHostAccess: 'read',
            access: allow
        }
        const declare = (actions: object[], access?: object) =>
            provider.getViewManifests.mockReturnValue([{ ...base, access, actions }])
        for (const access of [undefined, { publicVisitor: 'deny' }, { publicVisitor: 'unknown' }]) {
            declare([action], access)
            expect((await request(url + '/data')).status).toBe(403)
            expect((await invoke(summary, {})).status).toBe(403)
        }
        declare([action], allow)
        expect((await invoke(summary, {})).ok).toBe(true)
        for (const patch of [
            { access: undefined },
            { access: { publicVisitor: 'deny' } },
            { requiredHostAccess: 'edit' },
            { requiredHostAccess: undefined },
            { transport: 'file' },
            { permissions: ['extra'] },
            { access: { ...allow, resource: { kind: 'draft' } } }
        ]) {
            declare([{ ...action, ...patch }], allow)
            expect((await invoke(summary, {})).status).toBe(403)
        }
        // The same credential and selector must still be valid when the provider is dispatched.
        const approved = { ...base, access: allow, actions: [action] }
        for (const updated of [
            [{ ...approved, source: { provider: 'other' } }],
            [{ ...approved, source: { provider: 'reports.views', plugin: 'other' } }],
            [approved, approved],
            [
                {
                    ...approved,
                    actions: [{ ...action, access: { ...allow, resource: reports.actions.get('report.preview') } }]
                }
            ]
        ]) {
            provider.getViewManifests.mockReturnValueOnce([approved]).mockReturnValue(updated)
            expect((await invoke(summary, { reportId: 'id' })).status).toBe(403)
        }
        declare([action, action], allow)
        expect((await invoke(summary, {})).status).toBe(403)
        declare([action], { publicVisitor: 'deny' })
        expect((await invoke(summary, {})).status).toBe(403)
        expect(provider.executeViewAction).toHaveBeenCalledTimes(1)
    })

    it('propagates independent domain denials to both the original configuration View and project summary', async () => {
        const summary = async () => {
            getOverviewSummary.mockImplementationOnce(() =>
                authorizedVisitorAccess(app.get(AuthorizationService), 'alpha')
            )
            return (await request('/overview?projectId=alpha')).json()
        }
        const granted = await summary()
        expect(granted.allowedActions).toEqual(['conversation.read'])
        expect(granted.views).toContainEqual({ ...configuration, readActions: [] })
        const url = project + '/views/' + configuration.viewKey
        provider.getViewManifests.mockReturnValue([
            {
                ...manifest,
                slot: configuration.slot,
                key: 'configuration',
                source: { provider: PROJECT_CONFIGURATION_PROVIDER },
                actions: [...PROJECT_CONFIGURATION_ACTIONS, 'instructions'].map(read)
            }
        ])
        const [view] = await (await request(project + '/slots/' + configuration.slot + '/views')).json()
        expect(view.actions ?? []).toEqual([])
        expect((await request(url + '/data')).status).toBe(200)
        expect(readData.mock.calls[0][0].hostState).toEqual({
            restricted: true,
            projectConfigurationSections: ['experts', 'members', 'skills', 'automations']
        })
        for (const action of [...PROJECT_CONFIGURATION_ACTIONS, 'instructions', 'skill-upload/file']) {
            expect((await request(url + '/actions/' + action, 'POST')).status).toBe(403)
        }
        expect(provider.executeViewAction).not.toHaveBeenCalled()
        denied.add('conversation.read')
        denied.add('project.configuration.read')
        const restricted = await summary()
        expect(restricted.allowedActions).toEqual([])
        expect(restricted.views.map((item: { slot: string }) => item.slot)).not.toContain(configuration.slot)
        expect((await request(url + '/data')).status).toBe(403)
        expect(readData).toHaveBeenCalledTimes(1)
    })

    it('clears domain access after successful and failed reads', async () => {
        for (const failed of [false, true]) {
            let principal: ReturnType<typeof RequestContext.currentApiPrincipal>
            readData.mockImplementationOnce(async () => {
                principal = RequestContext.currentApiPrincipal()
                expect(projectViewRead('alpha', viewKey)).toMatchObject({ userId: 'visitor', ownerId: 'owner' })
                expect(() => projectViewRead('alpha', fileView.viewKey)).toThrow()
                if (failed) throw new Error('test provider failure')
                return { items: [] }
            })
            const response = await request(view + '/data')
            expect(response.status).toBe(failed ? 500 : 200)
            expect(principal?.id).toBe('visitor')
            const actor = jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(principal)
            const user = jest.spyOn(RequestContext, 'currentUser').mockReturnValue(principal)
            try {
                expect(() => projectViewRead('alpha', viewKey)).toThrow()
            } finally {
                user.mockRestore()
                actor.mockRestore()
            }
        }
    })

    it('reads only the live projection and entry, strips commands and ignores caller identity headers', async () => {
        const list = await request(project + '/slots/task.management/views')
        expect(list.status).toBe(200)
        expect(list.headers.get('cache-control')).toBe('no-store')
        const views = await list.json()
        expect(views).toHaveLength(1)
        expect(views[0]).toMatchObject({ key: viewKey, actions: [], view: { actions: [] } })
        expect(views[0]).not.toHaveProperty('clientCommands')
        expect(await (await request(view + '/manifest')).json()).toEqual(views[0])
        expect((await request(view + '/manifest', 'HEAD')).status).toBe(200)
        const response = await request(view + '/data', 'GET', {
            'tenant-id': 'other',
            'organization-id': 'other',
            'x-principal-user-id': 'owner',
            'x-scope-level': 'tenant'
        })
        expect(response.status).toBe(200)
        expect(response.headers.get('cache-control')).toBe('no-store')
        expect(await response.json()).toEqual({ items: [{ title: 'Public task' }] })
        expect(readData.mock.calls[0][0].hostState).toEqual({ restricted: true })
        expect(execute).toHaveBeenCalledWith(new ResolvePublicProjectQuery('alpha', 'tenant', 'org'))
        expect(findPublicProject).toHaveBeenLastCalledWith('alpha', { tenantId: 'tenant', organizationId: 'org' })
        expect(readData).toHaveBeenLastCalledWith(
            expect.objectContaining({
                tenantId: 'tenant',
                organizationId: 'org',
                hostId: 'alpha',
                userId: 'visitor',
                permissions: [AIPermissionsEnum.XPERT_PROJECT_VIEW]
            }),
            'timeline',
            expect.any(Object)
        )
        expect(readData.mock.calls.at(-1)[0]).not.toHaveProperty('ownerId')
        expect(await (await request(view + '/remote-component/entry')).text()).toContain('Timeline')
    })
    it.each([
        ['GET', '/project/beta/views/platform.project-tasks__timeline/data'],
        ['GET', '/agent/alpha/views/platform.project-tasks__timeline/manifest'],
        ['GET', project + '/slots/private/views'],
        ['GET', project + '/views/fixture__private/manifest'],
        ['GET', project + '/views/fixture__private/data'],
        ['GET', project + '/views/fixture__private/remote-component/entry'],
        ['GET', view + '/local-draft-binding?resourceId=draft'],
        ['GET', view + '/parameters/key/options'],
        ['GET', view + '/data?isDraft=true'],
        ['GET', view + '/manifest?parameters=%7B%7D'],
        ['GET', '/policy' + view + '/execute'],
        ['GET', '/policy' + view + '/manage'],
        ['POST', view + '/actions/write'],
        ['POST', view + '/actions/list'],
        ['POST', view + '/actions/pipeline-cancel'],
        ['POST', view + '/actions/unknown'],
        ['POST', view + '/actions/pipeline-list?isDraft=true'],
        ['POST', view + '/actions/pipeline-list/file'],
        ['POST', fileUrl + '/actions/save'],
        ['POST', '/project/beta/views/' + viewKey + '/actions/pipeline-list'],
        ['POST', view + '/actions/write/file'],
        ['POST', '/policy/chat'],
        ['GET', '/policy' + view + '/missing'],
        ['POST', '/policy' + view + '/write']
    ])('rejects %s %s before dispatch', async (method, path) => {
        expect((await request(path, method)).status).toBe(403)
        expect(findPublicProject).not.toHaveBeenCalled()
        expect(readData).not.toHaveBeenCalled()
    })
    const read = (key: string) => ({ key, label: { en_US: key }, actionType: 'invoke', requiredHostAccess: 'read' })
    it('intersects the host grant with declared JSON reads on the original Action endpoint', async () => {
        provider.getViewManifests.mockReturnValue([
            {
                ...manifest,
                actions: [
                    ...manifest.actions,
                    read('pipeline-list'),
                    read('unregistered'),
                    { ...read('pipeline-rounds'), requiredHostAccess: 'manage' },
                    { ...read('pipeline-analytics'), requiredHostAccess: undefined },
                    { ...read('pipeline-graph'), transport: 'file' }
                ]
            }
        ])
        const [published] = await (await request(project + '/slots/task.management/views')).json()
        expect(published.actions.map(({ key }) => key)).toEqual(['pipeline-list'])
        const response = await fetch(origin + view + '/actions/pipeline-list', {
            method: 'POST',
            headers: { authorization: 'Bearer cs-x-project', 'content-type': 'application/json' },
            body: JSON.stringify({ input: { limit: 10 } })
        })
        expect(response.status).toBe(201)
        expect(response.headers.get('cache-control')).toBe('no-store')
        expect(await response.json()).toMatchObject({ success: true, data: ['visible'] })
        expect(provider.executeViewAction).toHaveBeenCalledWith(
            expect.objectContaining({ userId: 'visitor' }),
            'timeline',
            'pipeline-list',
            expect.objectContaining({ input: { limit: 10 } })
        )
        for (const key of ['pipeline-rounds', 'pipeline-graph', 'pipeline-analytics', 'unregistered']) {
            expect((await request(view + '/actions/' + key, 'POST')).status).toBe(403)
        }
        findPublicProject.mockResolvedValueOnce({ ...row, projectId: 'different' })
        expect((await request(view + '/actions/pipeline-list', 'POST')).status).toBe(403)
        expect(provider.executeViewAction).toHaveBeenCalledTimes(1)
        expect(readData).not.toHaveBeenCalled()
    })
    it('uses a file.download denial in the overview, discovery and direct invocation even when execute is allowed', async () => {
        denied.add('file.download')
        getOverviewSummary.mockImplementationOnce(() => authorizedVisitorAccess(app.get(AuthorizationService), 'alpha'))
        const summary = await (await request('/overview?projectId=alpha')).json()
        expect(summary.views).toContainEqual({ ...fileView, readActions: ['list', 'read'] })
        provider.getViewManifests.mockReturnValue([
            {
                ...manifest,
                slot: fileView.slot,
                key: 'files',
                source: { provider: 'platform.workspace-files' },
                actions: ['list', 'read', 'download', 'save'].map(read)
            }
        ])
        const [published] = await (await request(project + '/slots/' + fileView.slot + '/views')).json()
        expect(published.actions.map((action: { key: string }) => action.key)).toEqual(['list', 'read'])
        provider.executeViewAction.mockImplementationOnce(async () => {
            expect(projectViewRead('alpha', fileView.viewKey)?.readActions).toEqual(['list', 'read'])
            return { success: true }
        })
        expect((await request(fileUrl + '/actions/read', 'POST')).status).toBe(201)
        expect((await request(fileUrl + '/actions/download', 'POST')).status).toBe(403)
        expect((await request(fileUrl + '/actions/save', 'POST')).status).toBe(403)
        denied.add('file.read')
        expect((await request(fileUrl + '/data')).status).toBe(403)
        expect((await request(fileUrl + '/actions/read', 'POST')).status).toBe(403)
        expect(provider.executeViewAction).toHaveBeenCalledTimes(1)
    })

    it('only runs the published file reads and never translates GET parameters into actions', async () => {
        const keys = ['list', 'read', 'download']
        provider.getViewManifests.mockReturnValue([
            {
                ...manifest,
                slot: fileView.slot,
                key: 'files',
                source: { provider: 'platform.workspace-files' },
                actions: keys.map(read)
            }
        ])
        for (const key of keys) expect((await request(fileUrl + '/actions/' + key, 'POST')).status).toBe(201)
        for (const key of ['upload', 'save', 'delete', 'pipeline-list', 'upload/file'])
            expect((await request(fileUrl + '/actions/' + key, 'POST')).status).toBe(403)
        const url = fileUrl + '/data?parameters=' + encodeURIComponent(JSON.stringify({ readAction: 'list' }))
        expect((await request(url)).status).toBe(400)
        expect(provider.executeViewAction).toHaveBeenCalledTimes(3)
        expect(readData).not.toHaveBeenCalled()
    })
    it('rejects non-invocation declarations even for a mapped read key', async () => {
        provider.getViewManifests.mockReturnValue([
            { ...manifest, actions: [{ ...read('pipeline-list'), actionType: 'navigate' }] }
        ])
        expect((await request(view + '/actions/pipeline-list', 'POST')).status).toBe(403)
        expect(provider.executeViewAction).not.toHaveBeenCalled()
    })
    it('does not dispatch to plugins shadowing an approved built-in key', async () => {
        source.mockReturnValue({ kind: 'plugin' })
        expect(await (await request(project + '/slots/task.management/views')).json()).toEqual([])
        expect((await request(view + '/data')).status).toBe(403)
        expect((await request(view + '/actions/pipeline-list', 'POST')).status).toBe(403)
        expect(provider.supports).not.toHaveBeenCalled()
    })
    it.each(['x-xpert-view-project-id', 'x-xpert-view-conversation-id'])('rejects %s', async (key) => {
        expect((await request(view + '/data', 'GET', { [key]: 'private' })).status).toBe(403)
    })
    it('honors resource denial, manifest restrictions and revocation on subsequent requests', async () => {
        expect((await request(view + '/data')).status).toBe(200)
        findPublicProject.mockResolvedValueOnce(null)
        expect((await request(view + '/data')).status).toBe(403)
        provider.getViewManifests.mockReturnValue([{ ...manifest, access: { publicVisitor: 'deny' } }])
        expect(await (await request(project + '/slots/task.management/views')).json()).toEqual([])
        for (const route of ['/data', '/manifest', '/remote-component/entry'])
            expect((await request(view + route)).status).toBe(403)
        provider.getViewManifests.mockReturnValue([
            { ...manifest, permissions: [AIPermissionsEnum.XPERT_PROJECT_EDIT] }
        ])
        expect((await request(view + '/data')).status).toBe(403)
        execute.mockResolvedValue(null)
        expect((await request(view + '/data')).status).toBe(401)
        expect(readData).toHaveBeenCalledTimes(1)
    })
    it.each([
        { projectId: 'other' },
        { tenantId: 'other' },
        { organizationId: 'other' },
        { views: [] },
        { projectId: '' },
        { target: { kind: 'unknown' } }
    ])('rejects invalid grant %j', async (change) => {
        execute.mockResolvedValue({ ...grant, ...change })
        expect((await request(view + '/data')).status).toBe(401)
        expect(findPublicProject).not.toHaveBeenCalled()
    })
    it('fails closed when the grant resolver is unavailable', async () => {
        execute.mockRejectedValueOnce(new Error('Private storage detail'))
        const response = await request(view + '/data')
        expect(response.status).toBe(401)
        expect(await response.text()).not.toContain('Private storage detail')
        expect(findPublicProject).not.toHaveBeenCalled()
    })
    it('accepts only linked, scoped workbench reads without inheriting chat, file or action authority', async () => {
        const projectId = '517cd74b-897b-479e-97ee-351f0d5da596'
        const binding = {
            id: 'display-secret',
            type: SecretTokenBindingType.PUBLIC_WORKBENCH,
            entityId: 'alpha',
            createdById: 'visitor',
            tenantId: 'tenant',
            organizationId: 'org',
            validUntil: new Date(Date.now() + 60000)
        }
        publication.getRawOne.mockResolvedValue({ id: 'alpha' })
        linked.mockResolvedValue({ project: { ...row, id: projectId, status: 'active', isPublic: true } })
        source.mockReturnValue({ kind: 'plugin', scopeKey: SYSTEM_GLOBAL_SCOPE, pluginName: reports.systemPlugin })
        provider.getViewManifests.mockReturnValue([publicReportView(manifest)])
        const headers = { 'x-xpert-view-project-id': projectId }
        const directory = '/agent/alpha/slots/agent.workbench/views'
        const report = '/agent/alpha/views/' + reports.viewKey
        tokens.findBySecret.mockResolvedValueOnce(binding)
        expect((await request(directory, 'GET', headers)).status).toBe(401)
        tokens.findBySecret.mockResolvedValue({ ...binding, grantSource: { kind: 'project', projectId } })
        const list = await request(directory, 'GET', headers)
        expect(list.status).toBe(200)
        expect((await list.json())[0].actions ?? []).toEqual([])
        for (const url of ['/manifest', '/remote-component/entry', '/data'])
            expect((await request(report + url, 'GET', headers)).status).toBe(200)
        expect(readData.mock.calls[0][0].hostState).toMatchObject({
            publicProjectId: projectId,
            publicWorkbenchOnly: true
        })
        for (const url of ['/policy/chat', report + '/actions/summary', report + '/actions/upload/file'])
            expect((await request(url, 'POST', headers)).status).toBe(403)
        expect((await request(directory)).status).toBe(403)
        expect((await request(directory, 'GET', { 'x-xpert-view-project-id': 'other' })).status).toBe(403)
        expect((await request(report + '/local-draft-binding?resourceId=file', 'GET', headers)).status).toBe(403)
        expect((await request(view + '/data', 'GET', headers)).status).toBe(403)
        expect(provider.executeViewAction).not.toHaveBeenCalled()
        expect(linked).not.toHaveBeenCalledWith('other', 'alpha')
    })

    it('binds public Workbench reads to the selected project, published features and per-action policy', async () => {
        tokens.findBySecret.mockResolvedValue({
            id: 'assistant-secret',
            type: SecretTokenBindingType.PUBLIC_XPERT,
            entityId: 'alpha',
            createdById: 'visitor',
            tenantId: 'tenant',
            organizationId: 'org',
            validUntil: new Date(Date.now() + 60000)
        })
        publication.getRawOne.mockResolvedValue({ id: 'alpha' })
        const selected = { ...row, id: 'beta', status: 'active', isPublic: true }
        linked.mockResolvedValue({ project: selected })
        const headers = { 'x-xpert-view-project-id': 'beta' }
        const work = '/agent/alpha'
        const directory = work + '/slots/agent.workbench/views'
        const report = work + '/views/' + reports.viewKey
        const preview = report + '/actions/report.preview'
        const send = (path: string, input: object) =>
            fetch(origin + path, {
                method: 'POST',
                headers: { ...headers, authorization: 'Bearer cs-x-project', 'content-type': 'application/json' },
                body: JSON.stringify({ input })
            })
        const get = (path: string) => request(path, 'GET', headers)
        const system = { kind: 'plugin', scopeKey: SYSTEM_GLOBAL_SCOPE, pluginName: reports.systemPlugin }
        const manifestForAgent = publicReportView(manifest)
        source.mockReturnValue(system)
        provider.getViewManifests.mockReturnValue([manifestForAgent])
        const list = await get(directory)
        expect(list.status).toBe(200)
        expect(list.headers.get('Cache-Control')).toContain('no-store')
        const [visible] = await list.json()
        expect(visible.actions.map((a: { key: string }) => a.key)).toEqual(['summary', 'report.preview'])
        expect(visible.clientCommands).toBeUndefined()
        expect(visible.dataSource.cache.enabled).toBe(false)
        expect(linked).toHaveBeenCalledWith('beta', 'alpha')
        expect((await get(report + '/manifest')).status).toBe(200)
        expect((await get(report + '/remote-component/entry')).status).toBe(200)
        expect((await get(report + '/data')).status).toBe(200)
        const [ctx] = readData.mock.calls[0]
        expect(ctx.hostState).toEqual({ restricted: true, publicProjectId: 'beta' })
        expect(ctx.capabilities.features).toContain('reports')
        expect(ctx).not.toHaveProperty('authorizedScope')
        expect(ctx).not.toHaveProperty('withRead')
        expect(ctx.runtimeScope).toBeUndefined()
        expect(ctx.workspaceId).toBeUndefined()
        const restricted = { project: { ...selected, settings: { publicWorkbenchOnly: true } } }
        linked.mockResolvedValue(restricted)
        expect((await get(report + '/data')).status).toBe(200)
        expect(readData.mock.calls.at(-1)?.[0].hostState).toEqual({
            restricted: true,
            publicProjectId: 'beta',
            publicWorkbenchOnly: true
        })
        linked.mockResolvedValue({ project: selected })
        readData.mockImplementationOnce(async () => {
            linked.mockResolvedValueOnce(restricted)
            return { items: ['before-scope-change'] }
        })
        const changed = await get(report + '/data')
        expect(changed.status).toBe(403)
        expect(await changed.text()).not.toContain('before-scope-change')
        for (const key of ['undeclared', 'edit', 'upload'])
            expect((await send(report + '/actions/' + key, {})).status).toBe(403)
        expect((await send(preview, {})).status).toBe(403)
        expect(provider.executeViewAction).not.toHaveBeenCalled()
        provider.executeViewAction.mockImplementationOnce(async () => {
            expect(projectDocumentRead('beta', 'one')).toMatchObject({
                systemPlugin: reports.systemPlugin,
                userId: 'visitor'
            })
            expect(() => projectDocumentRead('alpha', 'one')).toThrow()
            expect(() => projectDocumentRead('beta', 'other')).toThrow()
            return { success: true }
        })
        expect((await send(preview, { reportId: 'one' })).status).toBe(201)
        denied.add(pluginReadKey(reports, 'report.preview'))
        expect((await send(preview, { reportId: 'one' })).status).toBe(403)
        expect((await get(report + '/data')).status).toBe(200)
        denied.add(pluginReadKey(reports))
        expect((await get(report + '/manifest')).status).toBe(403)
        denied.clear()
        expect((await request(directory, 'GET', { ...headers, 'x-xpert-view-conversation-id': 'other' })).status).toBe(
            403
        )
        expect((await get(directory + '?isDraft=true')).status).toBe(403)
        expect((await get('/agent/alpha/slots/detail.sidebar/views')).status).toBe(403)
        for (const change of [
            { id: 'other' },
            { organizationId: 'other' },
            { tenantId: 'other' },
            { status: 'archived' }
        ]) {
            linked.mockResolvedValueOnce({ project: { ...selected, ...change } })
            expect((await get(directory)).status).toBe(403)
        }
        source.mockReturnValue({ ...system, scopeKey: 'tenant' })
        expect((await get(directory)).status).toBe(403)
        source.mockReturnValue(system)
        for (const override of [
            { access: undefined },
            { activation: { requiredFeatures: ['other'] } },
            { access: { publicVisitor: 'deny' } }
        ]) {
            provider.getViewManifests.mockReturnValueOnce([{ ...manifestForAgent, ...override }])
            expect((await get(directory)).status).toBe(403)
        }
        readData.mockImplementationOnce(async () => {
            linked.mockResolvedValueOnce({ project: { ...selected, isPublic: false } })
            return { items: ['revoked'] }
        })
        const revoked = await get(report + '/data')
        expect(revoked.status).toBe(403)
        expect(await revoked.text()).not.toContain('revoked')
    })
    it('separates assistant chat from project reads and checks publication on every authentication', async () => {
        const target = { kind: 'assistant', xpertId: 'alpha' }
        execute.mockResolvedValue({ ...grant, target })
        publication.getRawOne.mockResolvedValue({ id: 'alpha' })
        expect((await request('/policy/chat', 'POST')).status).toBe(401)
        expect(publication.getRawOne).not.toHaveBeenCalled()
        tokens.findBySecret.mockResolvedValue({
            id: 'assistant-secret',
            type: SecretTokenBindingType.PUBLIC_XPERT,
            entityId: 'alpha',
            createdById: 'visitor',
            tenantId: 'tenant',
            organizationId: 'org',
            validUntil: new Date(Date.now() + 60000)
        })
        expect(await (await request('/policy/chat', 'POST')).json()).toEqual(target)
        expect((await request(view + '/data')).status).toBe(403)
        publication.getRawOne.mockResolvedValue(null)
        expect((await request('/policy/chat', 'POST')).status).toBe(401)
    })
})

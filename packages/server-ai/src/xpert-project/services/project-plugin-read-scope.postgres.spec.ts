import { hostCapabilityBindings } from '../../runtime-bindings'
import { randomUUID } from 'node:crypto'
import { DataSource, EntitySchema } from 'typeorm'
import { ScopedViewRuntimeFactory } from '../../shared/runtime/caller-capabilities'
import {
    DefaultRuntimeCapabilityRegistry,
    ProjectAccessRuntimeCapability,
    SYSTEM_GLOBAL_SCOPE
} from '@xpert-ai/plugin-sdk'
import { recordProviderOrigin } from '../../../../server/src/plugin/provider-origin'
import { pluginCallerOwner, withPluginCaller as invoke, type LoadedPluginRecord } from '@xpert-ai/server-core'
import { PluginApplicationInstallation } from '../../plugin-resource/plugin-application-installation.entity'
import { Xpert } from '../../xpert/xpert.entity'
import { noAssistantPrincipal } from '../../xpert/assistant-principal/testing/no-assistant-principal.fixture'
import { XpertProject } from '../entities/project.entity'
import { XpertProjectMembership } from '../entities/project-membership.entity'
import { ProjectAccessRuntimeService } from './project-access-runtime.service'
import { XpertProjectAccessService } from './project-access.service'
import { XpertProjectXpertBindingService } from './project-xpert-binding.service'

const url = process.env.XPERT_EXECUTION_TEST_DATABASE_URL
const integration = url ? describe : describe.skip
const source = { kind: 'plugin' as const, pluginName: '@example/work', scopeKey: SYSTEM_GLOBAL_SCOPE }
const provider = {}
recordProviderOrigin(provider, { name: source.pluginName, scopeKey: source.scopeKey, version: '1', active: () => true })
const owner = pluginCallerOwner(provider, source)
function withPluginCaller<T>(
    origin: typeof source,
    identity: typeof actor,
    read: () => T,
    app?: Parameters<typeof invoke>[3]
) {
    return invoke(origin, identity, read, app, owner, {
        key: 'sample',
        operation: 'view.data.read',
        features: [],
        isDraft: false,
        restricted: false,
        context: { ...identity, hostType: 'agent', hostId: 'assistant', slots: [] }
    })
}
const actor = { tenantId: 'tenant', organizationId: 'org', userId: 'user' }
const installation = {
    pluginName: source.pluginName,
    appName: 'build',
    installationId: 'installed',
    ownerUserId: null,
    scope: 'organization' as const
}
const app = {
    type: 'app',
    name: 'build',
    projectTypes: [{ key: 'coding', title: 'Coding', binding: { kind: 'project' } }]
}
const loaded = (contents = [app], types = ['business-app']): LoadedPluginRecord => ({
    organizationId: SYSTEM_GLOBAL_SCOPE,
    name: source.pluginName,
    ctx: {},
    instance: { meta: { targetAppMeta: { xpert: { types, marketplace: { contents } } } } }
})

integration('Project runtime application isolation', () => {
    const schema = 'project_scope_' + randomUUID().replace(/-/g, '')
    const text = { type: 'varchar' as const }
    const base = { id: { ...text, primary: true }, tenantId: text, organizationId: text }
    let db: DataSource
    let access: XpertProjectAccessService
    let service: ProjectAccessRuntimeService
    const plugins = [loaded()]
    const list = async (projectIds?: string[]) =>
        (await service.listReadable({ actor, projectIds })).map((row) => row.projectId).sort()

    beforeAll(async () => {
        if (!new URL(url).pathname.startsWith('/xpert_execution_test_')) throw Error('Dedicated test database required')
        db = await new DataSource({
            type: 'postgres',
            url,
            schema,
            entities: [
                new EntitySchema<PluginApplicationInstallation>({
                    name: 'PluginApplicationInstallation',
                    target: PluginApplicationInstallation,
                    columns: { ...base, archivedAt: { type: 'timestamptz', nullable: true, deleteDate: true } }
                }),
                new EntitySchema<Xpert>({ name: 'Xpert', target: Xpert, columns: base }),
                new EntitySchema<XpertProject>({
                    name: 'XpertProject',
                    target: XpertProject,
                    columns: {
                        ...base,
                        name: text,
                        ownerId: text,
                        status: text,
                        applicationKey: { ...text, nullable: true },
                        applicationInstallationId: { ...text, nullable: true },
                        projectTypeKey: { ...text, nullable: true }
                    },
                    relations: { xperts: { type: 'many-to-many', target: 'Xpert', joinTable: true } }
                }),
                new EntitySchema<XpertProjectMembership>({
                    name: 'XpertProjectMembership',
                    target: XpertProjectMembership,
                    columns: {
                        ...base,
                        userId: text,
                        projectId: text,
                        role: text,
                        deletedAt: { type: 'timestamptz', nullable: true },
                        removedAt: { type: 'timestamptz', nullable: true }
                    }
                })
            ]
        }).initialize()
        await db.query('CREATE SCHEMA ' + schema)
        await db.synchronize()
        const projects = db.getRepository(XpertProject)
        access = new XpertProjectAccessService(
            projects,
            db.getRepository(XpertProjectMembership),
            new XpertProjectXpertBindingService(db.getRepository(Xpert), projects),
            noAssistantPrincipal
        )
        service = new ProjectAccessRuntimeService(projects, access, noAssistantPrincipal, plugins)
        const common = {
            tenantId: actor.tenantId,
            organizationId: actor.organizationId,
            ownerId: actor.userId,
            status: 'active' as const,
            applicationKey: source.pluginName + ':build',
            projectTypeKey: 'coding'
        }
        await projects.insert(
            [
                { id: 'own' },
                { id: 'foreign', applicationKey: '@example/other:build' },
                { id: 'sibling', applicationKey: source.pluginName + ':other' },
                { id: 'unknown', projectTypeKey: 'unregistered' },
                { id: 'plain', applicationKey: null, projectTypeKey: null },
                { id: 'private', ownerId: 'someone' },
                { id: 'outside', organizationId: 'another' },
                { id: 'other-tenant', tenantId: 'another' }
            ].map((row) => ({ ...common, name: row.id, ...row }))
        )
    })
    afterEach(() => {
        plugins[0] = loaded()
    })
    afterAll(async () => {
        if (db?.isInitialized) {
            await db.query('DROP SCHEMA ' + schema + ' CASCADE')
            await db.destroy()
        }
    })

    it('intersects project membership with both registered keys, including direct lookups and transaction rechecks', async () => {
        await withPluginCaller(source, actor, async () => {
            expect(await list()).toEqual(['own'])
            expect(await list(['foreign'])).toEqual([])
            await expect(
                service.assertAllReadableWithinTransaction(actor, ['own'], db.manager)
            ).resolves.toBeUndefined()
            await expect(
                service.assertAllReadableWithinTransaction(actor, ['foreign'], db.manager)
            ).rejects.toMatchObject({ status: 403 })
        })
        expect(await list()).toEqual(['foreign', 'own', 'plain', 'sibling', 'unknown'])
    })
    it('checks bound access across the View reader and injected registry', async () => {
        const root = new DefaultRuntimeCapabilityRegistry().register(ProjectAccessRuntimeCapability, service)
        const injected = new ScopedViewRuntimeFactory(root, hostCapabilityBindings()).registry()
        const factory = new ScopedViewRuntimeFactory(root, hostCapabilityBindings())
        await withPluginCaller(source, actor, async () => {
            for (const registry of [factory.create().capabilities, injected]) {
                const api = registry.require(ProjectAccessRuntimeCapability)
                expect((await api.listReadable({ actor })).map((x) => x.projectId)).toEqual(['own'])
                expect(await api.listReadable({ actor, projectIds: ['foreign'] })).toEqual([])
                await expect(api.listReadable({ actor: { ...actor, userId: 'different' } })).rejects.toMatchObject({
                    status: 403
                })
                await expect(api.assertEdit({ actor, projectId: 'foreign' })).rejects.toMatchObject({ status: 403 })
                await expect(api.assertManage({ actor, projectId: 'foreign' })).rejects.toMatchObject({ status: 403 })
            }
        })
        // Access outside a View continues to use the existing project permissions.
        expect((await injected.require(ProjectAccessRuntimeCapability).listReadable({ actor })).length).toBeGreaterThan(
            0
        )
        expect(await list(['own', 'foreign', 'private'])).toEqual(['foreign', 'own'])
    })
    it('restricts an Assistant principal even when it is bound to a foreign project', async () => {
        const assistant = { id: 'agent', tenantId: actor.tenantId, organizationId: actor.organizationId }
        await db.getRepository(Xpert).insert(assistant)
        for (const id of ['own', 'foreign']) {
            await db.createQueryBuilder().relation(XpertProject, 'xperts').of(id).add(assistant.id)
        }
        const principals = {
            isPrincipal: jest.fn().mockResolvedValue(true),
            find: jest.fn().mockResolvedValue({ assistant, assistants: [assistant] })
        }
        const runtime = new ProjectAccessRuntimeService(db.getRepository(XpertProject), access, principals, plugins)
        const rows = await withPluginCaller(source, actor, () => runtime.listReadable({ actor }))
        expect(rows.map((row) => row.projectId)).toEqual(['own'])
        expect(principals.find).toHaveBeenCalledTimes(2)
    })
    it('denies mismatched actors, provider origins and nested application conflicts', async () => {
        await expect(withPluginCaller({ ...source, scopeKey: 'unknown' }, actor, list)).rejects.toMatchObject({
            status: 403
        })
        expect(await withPluginCaller(source, { ...actor, userId: 'different' }, list)).toEqual([])
        expect(await withPluginCaller(source, actor, list, { ...installation, pluginName: '@example/other' })).toEqual(
            []
        )
        plugins[0] = loaded([app, { ...app, name: 'other' }])
        expect(await withPluginCaller(source, actor, list)).toEqual([])
        expect(await withPluginCaller(source, actor, list, installation)).toEqual(['own'])
        expect(
            await withPluginCaller(
                source,
                actor,
                () => withPluginCaller(source, actor, list, { ...installation, appName: 'other' }),
                installation
            )
        ).toEqual([])
    })
    it('keeps historical projects readable to their members but outside a fresh application', async () => {
        const projects = db.getRepository(XpertProject)
        const scope = { tenantId: actor.tenantId, organizationId: actor.organizationId }
        await db.getRepository(PluginApplicationInstallation).insert([
            { ...scope, id: 'retired', archivedAt: new Date() },
            { ...scope, id: installation.installationId }
        ])
        try {
            await projects.update('own', { applicationInstallationId: 'retired' })
            expect(await list(['own'])).toEqual(['own'])
            expect(await withPluginCaller(source, actor, list, installation)).toEqual([])
            expect(await withPluginCaller(source, actor, () => list(['own']))).toEqual([])
            await projects.update('own', { applicationInstallationId: installation.installationId })
            expect(await withPluginCaller(source, actor, list, installation)).toEqual(['own'])
        } finally {
            await projects.update('own', { applicationInstallationId: null })
        }
    })
    it('never offers a global project directory to an extension without registered project types', async () => {
        plugins[0] = loaded([])
        expect(await withPluginCaller(source, actor, () => list(['own']))).toEqual([])
        plugins[0] = loaded([], ['artifact-type'])
        expect(await withPluginCaller(source, actor, list)).toEqual([])
        expect(await withPluginCaller(source, actor, () => list(['own']))).toEqual(['own'])
        expect(await withPluginCaller(source, actor, () => list(['private']))).toEqual([])
    })
})

import { CommandBus } from '@nestjs/cqrs'
import { DataSource, FindOneOptions, FindOptionsWhere } from 'typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import {
    AiModelTypeEnum,
    AppPlatformConfiguration,
    appPlatformDefinitionSchema,
    appPlatformEnvironmentSchema,
    KnowledgebaseStatusEnum
} from '@xpert-ai/contracts'
import { KnowledgebaseService } from '../../knowledgebase/management/knowledgebase.service'
import { Knowledgebase } from '../../knowledgebase/persistence/knowledgebase.entity'
import { CopilotModel } from '../../copilot-model/copilot-model.entity'
import { executionIdentityFixture } from '../../shared/testing/execution-identity.fixture'
import { PluginApplicationInstallation } from '../plugin-application-installation.entity'
import { AppPlatformDelivery } from './app-platform-delivery.entity'
import { PlatformModels, PlatformModelsService } from './platform-models.service'
import { PlatformEmbeddingMigrationService } from './platform-embedding-migration.service'
import { PlatformResourceBinding } from './platform-resource-binding.entity'

jest.mock('../../knowledgebase/management/knowledgebase.service', () => ({ KnowledgebaseService: class {} }))

describe('managed knowledge embedding migration', () => {
    const definition = appPlatformDefinitionSchema.parse({
        schemaVersion: 1,
        key: 'platform',
        version: 1,
        branding: { name: 'Test' },
        registration: { role: 'APP_USER', organization: 'per-account' },
        apps: [
            {
                key: 'main',
                required: true,
                configurationRef: 'default',
                appRef: { pluginName: 'plugin', appName: 'app' }
            }
        ],
        experience: { home: 'main', navigation: ['main'] },
        entitlements: { defaultPlanRef: 'trial' }
    })
    const environment = appPlatformEnvironmentSchema.parse({
        schemaVersion: 1,
        configurations: {
            default: {
                primary: { provider: 'provider', model: 'chat' },
                embedding: { provider: 'provider', model: 'old' }
            }
        },
        plans: {
            trial: { trialDays: 7, creditLimit: 100, maxProjects: 10, maxUploadBytes: 1000, maxConcurrentRuns: 2 }
        }
    })
    const target = { copilotId: 'connection', model: 'new', modelType: AiModelTypeEnum.TEXT_EMBEDDING }
    function fixture() {
        const configuration = { definition, environment, digest: 'old' }
        const next: AppPlatformConfiguration = {
            ...configuration,
            environment: {
                ...environment,
                configurations: {
                    default: {
                        ...environment.configurations.default,
                        embedding: { provider: 'provider', model: 'new' }
                    }
                }
            }
        }
        const delivery = Object.assign(new AppPlatformDelivery(), {
            id: 'delivery',
            tenantId: 'tenant',
            organizationId: 'org',
            userId: 'beneficiary',
            configuration,
            apps: [{ key: 'main', status: 'ready', installationId: 'installation' }]
        })
        const kb = Object.assign(new Knowledgebase(), {
            id: 'kb',
            tenantId: 'tenant',
            organizationId: 'org',
            workspaceId: 'workspace',
            status: KnowledgebaseStatusEnum.READY,
            copilotModel: Object.assign(new CopilotModel(), { ...target, model: 'old' }),
            embeddingModelFingerprint: 'fingerprint'
        })
        const installationRows: PluginApplicationInstallation[] = [
            Object.assign(new PluginApplicationInstallation(), {
                id: 'installation',
                tenantId: 'tenant',
                organizationId: 'org',
                pluginName: 'plugin',
                appName: 'app',
                status: 'ready',
                workspaceId: 'workspace',
                resourceRefs: { 'knowledgebase:library': 'kb' }
            })
        ]
        const installations = {
            findOneBy: jest.fn(
                async (where: FindOptionsWhere<PluginApplicationInstallation>) =>
                    installationRows.find(
                        (row) =>
                            row.id === where.id &&
                            row.tenantId === where.tenantId &&
                            row.organizationId === where.organizationId &&
                            row.pluginName === where.pluginName &&
                            row.appName === where.appName &&
                            row.status === where.status
                    ) ?? null
            )
        }
        const kbRows: Knowledgebase[] = [kb]
        const kbs = {
            findOne: jest.fn(async (options: FindOneOptions<Knowledgebase>) => {
                const where = options.where
                if (Array.isArray(where)) throw new Error('Expected a scoped knowledgebase query')
                return (
                    kbRows.find(
                        (row) =>
                            row.id === where.id &&
                            row.tenantId === where.tenantId &&
                            row.organizationId === where.organizationId &&
                            row.workspaceId === where.workspaceId
                    ) ?? null
                )
            })
        }
        const bindingRows: PlatformResourceBinding[] = []
        const bindings = {
            findOneBy: jest.fn(
                async (where: FindOptionsWhere<PlatformResourceBinding>) =>
                    bindingRows.find(
                        (row) =>
                            row.deliveryId === where.deliveryId &&
                            row.tenantId === where.tenantId &&
                            row.organizationId === where.organizationId &&
                            row.consumerApp === where.consumerApp &&
                            row.resourceKey === where.resourceKey &&
                            row.knowledgebaseId === where.knowledgebaseId
                    ) ?? null
            )
        }
        const database = {
            getRepository: jest.fn((entity) => {
                if (entity === PluginApplicationInstallation) return installations
                if (entity === Knowledgebase) return kbs
                if (entity === PlatformResourceBinding) return bindings
                throw new Error('Unexpected repository')
            })
        }
        const commands = {
            execute: jest.fn(async () =>
                executionIdentityFixture({ userId: 'beneficiary', tenantId: 'tenant', organizationId: 'org' })
            )
        }
        const models = {
            resolve: jest.fn<Promise<PlatformModels>, Parameters<PlatformModelsService['resolve']>>(
                async (_tenant, _org, config) => ({
                    primary: {},
                    auxiliary: [],
                    embeddingModelId: `connection/${encodeURIComponent(config.embedding.model)}`,
                    billingModels: [{ ...target, model: config.embedding.model, provider: config.embedding.provider }]
                })
            )
        }
        const knowledgebases = {
            updateKnowledgebase: jest.fn(async (id: string, _patch: Partial<Knowledgebase>) => {
                expect(RequestContext.currentUserId()).toBe('beneficiary')
                const current = kbRows.find((row) => row.id === id)
                if (!current) throw new Error('Missing knowledgebase')
                return { ...current, status: KnowledgebaseStatusEnum.REBUILDING }
            }),
            startEmbeddingRebuild: jest.fn(async (id: string) => {
                const current = kbRows.find((row) => row.id === id)
                if (!current) throw new Error('Missing knowledgebase')
                return { ...current, status: KnowledgebaseStatusEnum.REBUILDING }
            })
        }
        const service = new PlatformEmbeddingMigrationService(
            database as unknown as DataSource,
            commands as unknown as CommandBus,
            models as unknown as PlatformModelsService,
            knowledgebases as unknown as KnowledgebaseService
        )
        return {
            service,
            delivery,
            next,
            kb,
            commands,
            installations,
            kbs,
            knowledgebases,
            models,
            installationRows,
            kbRows,
            bindingRows,
            bindings
        }
    }
    function sharedFixture(ownerChanges = false) {
        const f = fixture()
        const owner = {
            ...definition.apps[0],
            key: 'owner',
            configurationRef: 'owner',
            appRef: { pluginName: 'plugin', appName: 'owner' }
        }
        const apps = [{ ...definition.apps[0], dependsOn: ['owner'] }, owner]
        const shared = {
            type: 'knowledgebase' as const,
            from: { app: 'owner', resource: 'exported' },
            to: { app: 'main', resource: 'library' }
        }
        f.delivery.configuration = {
            ...f.delivery.configuration,
            definition: { ...definition, apps, bindings: [shared] },
            environment: {
                ...environment,
                configurations: {
                    ...environment.configurations,
                    owner: {
                        ...environment.configurations.default,
                        embedding: { provider: 'provider', model: ownerChanges ? 'old' : 'new' }
                    }
                }
            }
        }
        f.next = {
            ...f.next,
            definition: { ...definition, apps, bindings: [shared] },
            environment: {
                ...f.next.environment,
                configurations: {
                    ...f.next.environment.configurations,
                    owner: { ...environment.configurations.default, embedding: { provider: 'provider', model: 'new' } }
                }
            }
        }
        f.delivery.apps.push({ key: 'owner', status: 'ready', attempts: 1, installationId: 'owner-installation' })
        f.installationRows[0].resourceRefs['shared:knowledgebase:library'] = 'kb'
        f.installationRows.push(
            Object.assign(new PluginApplicationInstallation(), {
                id: 'owner-installation',
                tenantId: 'tenant',
                organizationId: 'org',
                pluginName: 'plugin',
                appName: 'owner',
                status: 'ready',
                workspaceId: 'owner-workspace',
                resourceRefs: { 'knowledgebase:exported': 'kb' }
            })
        )
        f.kb.workspaceId = 'owner-workspace'
        f.bindingRows.push(
            Object.assign(new PlatformResourceBinding(), {
                deliveryId: 'delivery',
                tenantId: 'tenant',
                organizationId: 'org',
                consumerApp: 'main',
                resourceKey: 'library',
                knowledgebaseId: 'kb'
            })
        )
        return f
    }
    beforeEach(() => jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true))
    afterEach(() => jest.restoreAllMocks())
    it('starts a normal rebuild under a freshly restored beneficiary and only from persisted resource scope', async () => {
        const f = fixture()
        await expect(f.service.migrate(f.delivery, f.next, true)).resolves.toMatchObject({ ready: false })
        expect(f.installations.findOneBy).toHaveBeenCalledWith(
            expect.objectContaining({
                tenantId: 'tenant',
                organizationId: 'org',
                pluginName: 'plugin',
                appName: 'app',
                status: 'ready'
            })
        )
        expect(f.kbs.findOne).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: 'kb', tenantId: 'tenant', organizationId: 'org', workspaceId: 'workspace' }
            })
        )
        expect(f.knowledgebases.updateKnowledgebase).toHaveBeenCalledWith(
            'kb',
            expect.objectContaining({ copilotModel: expect.objectContaining(target) })
        )
        expect(f.commands.execute).toHaveBeenCalledWith(
            expect.objectContaining({
                actor: { kind: 'user', userId: 'beneficiary', tenantId: 'tenant', organizationId: 'org' }
            })
        )
    })
    it('never stages during readiness checks and waits for actual promotion', async () => {
        const f = fixture()
        expect((await f.service.migrate(f.delivery, f.next, false)).ready).toBe(false)
        expect(f.knowledgebases.updateKnowledgebase).not.toHaveBeenCalled()
        Object.assign(f.kb.copilotModel, target)
        expect((await f.service.migrate(f.delivery, f.next, false)).ready).toBe(true)
    })
    it('does not requeue an active rebuild and resumes only the same pending target', async () => {
        const f = fixture()
        Object.assign(f.kb, {
            pendingCopilotModelId: 'pending',
            pendingCopilotModel: Object.assign(new CopilotModel(), target),
            status: KnowledgebaseStatusEnum.REBUILDING
        })
        await f.service.migrate(f.delivery, f.next, true)
        expect(f.knowledgebases.startEmbeddingRebuild).not.toHaveBeenCalled()
        f.kb.status = KnowledgebaseStatusEnum.REBUILD_FAILED
        await f.service.migrate(f.delivery, f.next, true)
        expect(f.knowledgebases.startEmbeddingRebuild).toHaveBeenCalledTimes(1)
        f.kb.pendingCopilotModel.model = 'different'
        await expect(f.service.migrate(f.delivery, f.next, true)).rejects.toMatchObject({ status: 409 })
    })
    it('rejects missing/cross-workspace resources before any mutation', async () => {
        const f = fixture()
        f.kbs.findOne.mockResolvedValue(null)
        await expect(f.service.migrate(f.delivery, f.next, true)).rejects.toMatchObject({ status: 409 })
        expect(f.knowledgebases.updateKnowledgebase).not.toHaveBeenCalled()
    })
    it('honors revoked beneficiary access', async () => {
        const f = fixture()
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(false)
        await expect(f.service.migrate(f.delivery, f.next, true)).rejects.toMatchObject({ status: 403 })
        expect(f.kbs.findOne).not.toHaveBeenCalled()
    })
    it('does not restore identity when no embedding setting changes', async () => {
        const f = fixture()
        await expect(f.service.migrate(f.delivery, f.delivery.configuration, false)).resolves.toEqual({
            ready: true,
            resources: []
        })
        expect(f.commands.execute).not.toHaveBeenCalled()
    })

    it.each(['new', 'embedding/new%v2'])(
        'selects the configured embeddingModelId (%s), not an auxiliary embedding',
        async (model) => {
            const f = fixture()
            const selected = { ...target, model, provider: 'provider' }
            const auxiliary = { ...target, model: 'auxiliary', provider: 'provider' }
            f.next.environment.configurations.default.embedding.model = model
            f.models.resolve.mockResolvedValue({
                primary: {},
                auxiliary: [auxiliary],
                embeddingModelId: `connection/${encodeURIComponent(model)}`,
                billingModels: [auxiliary, selected]
            })
            Object.assign(f.kb.copilotModel, auxiliary)
            expect((await f.service.migrate(f.delivery, f.next, false)).ready).toBe(false)
            await f.service.migrate(f.delivery, f.next, true)
            expect(f.knowledgebases.updateKnowledgebase).toHaveBeenCalledWith(
                'kb',
                expect.objectContaining({
                    copilotModel: expect.objectContaining({ ...target, model })
                })
            )
            Object.assign(f.kb.copilotModel, selected)
            expect((await f.service.migrate(f.delivery, f.next, false)).ready).toBe(true)
        }
    )

    it('rejects a missing configured embedding binding instead of falling back to an auxiliary model', async () => {
        const f = fixture()
        f.models.resolve.mockResolvedValue({
            primary: {},
            auxiliary: [],
            embeddingModelId: 'connection/missing',
            billingModels: [{ ...target, provider: 'provider' }]
        })
        await expect(f.service.migrate(f.delivery, f.next, true)).rejects.toMatchObject({
            response: { code: 'application_model_binding_unavailable' }
        })
        expect(f.knowledgebases.updateKnowledgebase).not.toHaveBeenCalled()
    })

    it('resolves an imported library through its persisted binding and unchanged owning installation', async () => {
        const f = sharedFixture()
        f.next.environment.configurations.default.embedding.model = 'consumer-local-model'
        Object.assign(f.kb.copilotModel, target)
        await expect(f.service.migrate(f.delivery, f.next, false)).resolves.toEqual({
            ready: true,
            resources: [{ id: 'kb', status: KnowledgebaseStatusEnum.READY, ready: true }]
        })
        expect(f.kbs.findOne).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    id: 'kb',
                    tenantId: 'tenant',
                    organizationId: 'org',
                    workspaceId: 'owner-workspace'
                }
            })
        )
        expect(f.models.resolve).toHaveBeenCalledWith('tenant', 'org', f.next.environment.configurations.owner)
        expect(f.knowledgebases.updateKnowledgebase).not.toHaveBeenCalled()
    })

    it.each([false, true])(
        'deduplicates a shared library independently of owner-first ordering (%s)',
        async (ownerFirst) => {
            const f = sharedFixture(true)
            if (ownerFirst) f.next.definition.apps.reverse()
            await f.service.migrate(f.delivery, f.next, true)
            expect(f.knowledgebases.updateKnowledgebase).toHaveBeenCalledTimes(1)
            expect(f.kbs.findOne).toHaveBeenCalledTimes(1)
        }
    )

    it.each([
        'binding',
        'definition',
        'binding-tenant',
        'binding-organization',
        'binding-delivery',
        'binding-id',
        'marker',
        'owner-reference',
        'tenant',
        'organization',
        'workspace',
        'installation'
    ])('rejects a broken shared %s before any mutation', async (broken) => {
        const f = sharedFixture()
        if (broken === 'binding') f.bindingRows.length = 0
        if (broken === 'definition') f.next.definition.bindings = []
        if (broken === 'binding-tenant') f.bindingRows[0].tenantId = 'other'
        if (broken === 'binding-organization') f.bindingRows[0].organizationId = 'other'
        if (broken === 'binding-delivery') f.bindingRows[0].deliveryId = 'other'
        if (broken === 'binding-id') f.bindingRows[0].knowledgebaseId = 'other'
        if (broken === 'marker') delete f.installationRows[0].resourceRefs['shared:knowledgebase:library']
        if (broken === 'owner-reference') f.installationRows[1].resourceRefs['knowledgebase:exported'] = 'other'
        if (broken === 'tenant') f.installationRows[1].tenantId = 'other'
        if (broken === 'organization') f.installationRows[1].organizationId = 'other'
        if (broken === 'workspace') f.kb.workspaceId = 'other'
        if (broken === 'installation') f.installationRows[1].status = 'failed'
        await expect(f.service.migrate(f.delivery, f.next, true)).rejects.toMatchObject({ status: 409 })
        expect(f.knowledgebases.updateKnowledgebase).not.toHaveBeenCalled()
        expect(f.knowledgebases.startEmbeddingRebuild).not.toHaveBeenCalled()
    })

    it('validates all resources before starting a rebuild', async () => {
        const f = fixture()
        f.installationRows[0].resourceRefs['knowledgebase:missing'] = 'missing'
        await expect(f.service.migrate(f.delivery, f.next, true)).rejects.toMatchObject({ status: 409 })
        expect(f.knowledgebases.updateKnowledgebase).not.toHaveBeenCalled()
    })

    it('does not start earlier resources when a later resource has a conflicting pending target', async () => {
        const f = fixture()
        f.installationRows[0].resourceRefs['knowledgebase:other'] = 'other'
        f.kbRows.push(
            Object.assign(new Knowledgebase(), {
                ...f.kb,
                id: 'other',
                pendingCopilotModelId: 'pending',
                pendingCopilotModel: { ...target, model: 'conflicting-target' }
            })
        )
        await expect(f.service.migrate(f.delivery, f.next, true)).rejects.toMatchObject({ status: 409 })
        expect(f.knowledgebases.updateKnowledgebase).not.toHaveBeenCalled()
        expect(f.knowledgebases.startEmbeddingRebuild).not.toHaveBeenCalled()
    })

    it.each([false, true])('skips an uninstalled optional application (enabled: %s)', async (enabled) => {
        const f = fixture()
        const optional = {
            ...definition.apps[0],
            key: 'unused',
            required: false,
            enabled,
            appRef: { pluginName: 'plugin', appName: 'unused' }
        }
        f.delivery.configuration = {
            ...f.delivery.configuration,
            definition: { ...definition, apps: [...definition.apps, { ...optional, enabled: false }] }
        }
        f.next.definition = { ...definition, apps: [...definition.apps, optional] }
        f.delivery.apps.push({ key: 'unused', status: 'disabled', attempts: 0 })
        Object.assign(f.kb.copilotModel, target)
        await expect(f.service.migrate(f.delivery, f.next, false)).resolves.toMatchObject({ ready: true })
        expect(f.installations.findOneBy).toHaveBeenCalledTimes(1)
    })

    it('defers a disabled installed library and checks its actual index when re-enabled with unchanged configuration', async () => {
        const f = fixture()
        const optional = {
            ...definition.apps[0],
            key: 'unused',
            configurationRef: 'optional',
            required: false,
            enabled: false,
            appRef: { pluginName: 'plugin', appName: 'unused' }
        }
        f.delivery.configuration = {
            ...f.delivery.configuration,
            definition: { ...definition, apps: [...definition.apps, optional] },
            environment: {
                ...environment,
                configurations: { ...environment.configurations, optional: environment.configurations.default }
            }
        }
        f.next = {
            ...f.next,
            definition: f.delivery.configuration.definition,
            environment: {
                ...environment,
                configurations: { ...environment.configurations, optional: f.next.environment.configurations.default }
            }
        }
        f.delivery.apps.push({
            key: 'unused',
            status: 'disabled',
            attempts: 1,
            installationId: 'optional-installation'
        })
        f.installationRows.push(
            Object.assign(new PluginApplicationInstallation(), {
                ...f.installationRows[0],
                id: 'optional-installation',
                appName: 'unused',
                workspaceId: 'optional-workspace',
                resourceRefs: { 'knowledgebase:library': 'optional-kb' }
            })
        )
        f.kbRows.push(
            Object.assign(new Knowledgebase(), { ...f.kb, id: 'optional-kb', workspaceId: 'optional-workspace' })
        )
        await expect(f.service.migrate(f.delivery, f.next, true)).resolves.toEqual({ ready: true, resources: [] })
        expect(f.commands.execute).not.toHaveBeenCalled()
        f.delivery.configuration = structuredClone(f.next)
        f.next = {
            ...f.next,
            definition: { ...f.next.definition, apps: [definition.apps[0], { ...optional, enabled: true }] }
        }
        expect((await f.service.migrate(f.delivery, f.next, false)).ready).toBe(false)
        await f.service.migrate(f.delivery, f.next, true)
        expect(f.knowledgebases.updateKnowledgebase).toHaveBeenCalledWith(
            'optional-kb',
            expect.objectContaining({
                copilotModel: expect.objectContaining(target)
            })
        )
    })

    it.each(['ready', 'initializing', 'failed', 'disabled'] as const)(
        'does not treat an incomplete %s installation as a first install',
        async (status) => {
            const f = fixture()
            f.delivery.apps[0].status = status
            f.delivery.apps[0].attempts = 1
            delete f.delivery.apps[0].installationId
            await expect(f.service.migrate(f.delivery, f.next, true)).rejects.toMatchObject({ status: 409 })
            expect(f.knowledgebases.updateKnowledgebase).not.toHaveBeenCalled()
        }
    )
})

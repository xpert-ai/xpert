import { ProjectPluginRead } from '../catalog/project-plugin-read'
import { ListAgentProjectAppsHandler } from '../projects/queries/handlers/list-project-apps.handler'
import { ListAgentProjectAppsQuery } from '../projects/queries/list-project-apps.query'
import { ListAgentPluginProjectTypesHandler } from '../projects/queries/handlers/list-project-types.handler'
import { ListAgentPluginProjectTypesQuery } from '../projects/queries/list-project-types.query'
// Run against disposable PostgreSQL; all state is isolated in a random schema and private filesystem root.
jest.mock('i18next', () => ({ t: (key: string, options?: { reason?: string }) => options?.reason ?? key }))
jest.mock('../persistence/agent-plugin.entity', () => ({
    AgentPluginPackage: class {},
    AgentResourceBinding: class {}
}))
jest.mock('../persistence/agent-plugin-publication.entity', () => ({ AgentPluginPublication: class {} }))
jest.mock('../connectors/agent-plugin-connector.service', () => ({ AgentPluginConnectorService: class {} }))
jest.mock('../../plugin-resource/installation/plugin-resource-installer.service', () => ({
    PluginResourceInstallerService: class {}
}))
jest.mock('../../skill-package/skill-package.entity', () => ({ SkillPackage: class {} }))
jest.mock('../../xpert-toolset/xpert-toolset.entity', () => ({ XpertToolset: class {} }))
jest.mock('@xpert-ai/server-core', () => ({ TenantSetting: class {} }))
jest.mock('../../xpert-project/services/project-access-runtime.service', () => ({
    ProjectAccessRuntimeService: class {}
}))
jest.mock('../../xpert-project/services/project-access.service', () => ({ XpertProjectAccessService: class {} }))
jest.mock('../../shared/volume/work-area', () => ({ XpertWorkAreaResolver: class {} }))
jest.mock('../../shared/volume/content-file-ownership.service', () => ({ ContentFileOwnershipService: class {} }))
import { DataSource, EntitySchema } from 'typeorm'
import { TenantSetting } from '@xpert-ai/server-core'
import {
    RequestContext,
    ProjectPipelineContributionRegistry,
    ProjectPipelineRuntimeAdapterRegistry
} from '@xpert-ai/plugin-sdk'
import { getConfig, resetConfig, setConfig } from '@xpert-ai/server-config'
import { RolesEnum, configureProjectPipelineFromForm, AGENT_PROJECT_ADAPTERS as refs } from '@xpert-ai/contracts'
import { DiscoveryService, ModuleRef, Reflector } from '@nestjs/core'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { PipelineTemplateManagement } from '../pipeline-templates/template-management.service'
import { ForbiddenException } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import { cp, mkdtemp, mkdir, readFile, realpath, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AgentPluginPackage, AgentResourceBinding } from '../persistence/agent-plugin.entity'
import { AgentPluginPublication } from '../persistence/agent-plugin-publication.entity'
import { AgentPluginService } from '../packages/agent-plugin.service'
import { AgentPluginInstallationsService } from '../installations/agent-plugin-installations.service'
import { AgentPluginConnectorService } from '../connectors/agent-plugin-connector.service'
import { PluginResourceInstallerService } from '../../plugin-resource/installation/plugin-resource-installer.service'
import { AgentPluginPublicationService } from './publication.service'
import { PipelinePublicationWorkarea } from './publication-workarea.service'
import { AgentPipelineTemplateValidation } from '../pipeline-templates/template-validation.service'
import { AgentPipelineTemplateResources } from '../pipeline-templates/template-resources.service'
import { RetainAgentPipelineTemplateHandler } from '../pipeline-templates/commands/handlers/retain-pipeline-template.handler'
import { RetainAgentPipelineTemplateCommand } from '../pipeline-templates/commands/retain-pipeline-template.command'
import { ListAgentPipelineTemplatesHandler } from '../pipeline-templates/queries/handlers/list-pipeline-templates.handler'
import { ListAgentPipelineTemplatesQuery } from '../pipeline-templates/queries/list-pipeline-templates.query'
import { pipelineTemplateContribution } from '../pipeline-templates/template-contribution'
import { writePipelineTemplateFixture } from '../pipeline-templates/template-fixture'
import { AgentProjectPipelineContribution } from '../projects/project-pipeline.contribution'
import { ProjectAccessRuntimeService } from '../../xpert-project/services/project-access-runtime.service'
import { XpertWorkAreaResolver } from '../../shared/volume/work-area'
import { VolumeHandle } from '../../shared/volume/volume'
import * as snapshots from './workarea-snapshot'

const databaseUrl = process.env.AGENT_PLUGIN_TEST_DATABASE_URL
const suite = databaseUrl ? describe : describe.skip
suite('Pipeline publication: real PostgreSQL, immutable files and durable receipts', () => {
    const actor = { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() }
    const scope = { context: { actor, projectId: randomUUID() }, xpertId: randomUUID() }
    const schema = `publication_${randomUUID().replace(/-/g, '')}`
    const previousConfig = getConfig()
    let database: DataSource, root: string, source: string
    let plugins: AgentPluginService, publication: AgentPluginPublicationService
    let installations: AgentPluginInstallationsService, management: PipelineTemplateManagement
    const ownership = { assertUnmanaged: jest.fn() }
    let workarea: PipelinePublicationWorkarea,
        validation: AgentPipelineTemplateValidation,
        resources: AgentPipelineTemplateResources
    let retainTemplate: RetainAgentPipelineTemplateHandler, listTemplates: ListAgentPipelineTemplatesHandler
    let adapters: ProjectPipelineRuntimeAdapterRegistry
    const manage = jest.fn(async () => ({ role: 'owner', applicationKey: 'platform', projectTypeKey: 'general' }))
    const assistant = jest.fn(async () => undefined)
    const runtimeCall = jest.fn(async () => {
        throw new Error('validation must not execute adapters')
    })
    const common = {
        id: { type: 'uuid' as const, primary: true, generated: 'uuid' as const },
        tenantId: { type: 'uuid' as const },
        organizationId: { type: 'uuid' as const, nullable: true }
    }
    const makePublication = (connection = database) =>
        new AgentPluginPublicationService(
            connection.getRepository(AgentPluginPublication),
            workarea,
            validation,
            plugins
        )
    beforeAll(async () => {
        root = await realpath(await mkdtemp(join(tmpdir(), 'pipeline-publication-')))
        source = join(root, 'workarea/draft')
        await mkdir(source, { recursive: true })
        setConfig({
            assetOptions: { ...previousConfig.assetOptions, dataPath: root, agentPluginPath: join(root, 'packages') }
        })
        const bootstrap = await new DataSource({ type: 'postgres', url: databaseUrl }).initialize()
        await bootstrap.query(`CREATE SCHEMA "${schema}"`)
        await bootstrap.destroy()
        database = new DataSource({
            type: 'postgres',
            url: databaseUrl,
            schema,
            synchronize: true,
            entities: [
                new EntitySchema({
                    name: 'AgentPluginPackage',
                    target: AgentPluginPackage,
                    tableName: 'agent_plugin_package',
                    columns: {
                        ...common,
                        rootPath: { type: 'varchar' },
                        digest: { type: 'varchar' },
                        descriptor: { type: 'jsonb' },
                        source: { type: 'jsonb' },
                        createdAt: { type: 'timestamptz', createDate: true }
                    }
                }),
                new EntitySchema({
                    name: 'AgentResourceBinding',
                    target: AgentResourceBinding,
                    tableName: 'agent_resource_binding',
                    columns: {
                        ...common,
                        title: { type: 'varchar' },
                        description: { type: 'varchar', nullable: true },
                        version: { type: 'varchar' },
                        definition: { type: 'jsonb' },
                        workspaceIds: { type: 'jsonb' },
                        installations: { type: 'jsonb' },
                        expertVersions: { type: 'jsonb' },
                        enabled: { type: 'boolean' },
                        cleanupEligible: { type: 'boolean', default: false },
                        createdAt: { type: 'timestamptz', createDate: true }
                    }
                }),
                new EntitySchema({
                    name: 'TenantSetting',
                    target: TenantSetting,
                    tableName: 'tenant_setting',
                    columns: {
                        id: common.id,
                        tenantId: common.tenantId,
                        name: { type: 'varchar' },
                        value: { type: 'text' }
                    }
                }),
                new EntitySchema({
                    name: 'AgentPluginPublication',
                    target: AgentPluginPublication,
                    tableName: 'agent_plugin_publication',
                    columns: {
                        ...common,
                        scopeKey: { type: 'varchar' },
                        requestId: { type: 'uuid' },
                        requestDigest: { type: 'varchar' },
                        digest: { type: 'varchar' },
                        userId: { type: 'uuid' },
                        projectId: { type: 'uuid' },
                        xpertId: { type: 'uuid' },
                        directory: { type: 'varchar' },
                        status: { type: 'varchar' },
                        receipt: { type: 'jsonb', nullable: true }
                    },
                    uniques: [{ columns: ['tenantId', 'scopeKey', 'requestId'] }]
                })
            ]
        })
        await database.initialize()
        plugins = new AgentPluginService(
            database.getRepository(AgentPluginPackage),
            database.getRepository(AgentResourceBinding),
            {} as ModuleRef
        )
        const volume = new VolumeHandle(
            { tenantId: actor.tenantId, catalog: 'projects', projectId: scope.context.projectId },
            join(root, 'workarea'),
            join(root, 'workarea'),
            'http://localhost/volume'
        )
        const areas = Object.assign(Object.create(XpertWorkAreaResolver.prototype) as XpertWorkAreaResolver, {
            resolve: jest.fn(async () => ({ volume, defaultPath: { relativePath: '' } }))
        })
        const access = Object.assign(
            Object.create(ProjectAccessRuntimeService.prototype) as ProjectAccessRuntimeService,
            { assertManage: manage }
        )
        const commands = Object.assign(Object.create(CommandBus.prototype) as CommandBus, { execute: assistant })
        workarea = new PipelinePublicationWorkarea(areas, access, commands, ownership)
        const discovery = Object.create(DiscoveryService.prototype) as DiscoveryService
        const contributions = new ProjectPipelineContributionRegistry(discovery, new Reflector())
        contributions.upsert(new AgentProjectPipelineContribution())
        adapters = new ProjectPipelineRuntimeAdapterRegistry(discovery, new Reflector())
        const owner = { kind: 'plugin' as const, pluginName: 'test-host', scopeKey: actor.organizationId }
        for (const adapter of [
            { kind: 'subject' as const, ref: refs.subject, resolve: runtimeCall, checkCurrent: runtimeCall },
            {
                kind: 'schema' as const,
                ref: refs.subjectSchema,
                parse: () => {
                    throw new Error('must not parse at validation')
                }
            },
            {
                kind: 'schema' as const,
                ref: refs.evidenceSchema,
                parse: () => {
                    throw new Error('must not parse at validation')
                }
            },
            {
                kind: 'assistant_operation' as const,
                ref: refs.initialOperation,
                prepare: runtimeCall,
                collect: runtimeCall
            },
            { kind: 'assistant_operation' as const, ref: refs.operation, prepare: runtimeCall, collect: runtimeCall },
            { kind: 'completion' as const, ref: refs.completion, evaluate: runtimeCall },
            { kind: 'policy' as const, ref: refs.approval, evaluate: runtimeCall, authorizeDecision: runtimeCall }
        ])
            adapters.register(`${adapter.kind}:${adapter.ref}`, adapter, owner)
        validation = new AgentPipelineTemplateValidation(access, contributions, adapters)
        installations = new AgentPluginInstallationsService(
            database.getRepository(AgentPluginPackage),
            database.getRepository(AgentResourceBinding),
            {} as PluginResourceInstallerService,
            {} as AgentPluginConnectorService
        )
        resources = new AgentPipelineTemplateResources(installations)
        retainTemplate = new RetainAgentPipelineTemplateHandler(resources, installations)
        listTemplates = new ListAgentPipelineTemplatesHandler(resources, installations)
        management = new PipelineTemplateManagement(
            installations,
            resources,
            workarea,
            Object.create(QueryBus.prototype)
        )
        publication = makePublication()
    })
    beforeEach(async () => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(actor.tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(actor.organizationId)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(actor.userId)
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({ role: { name: RolesEnum.ADMIN } } as ReturnType<
            typeof RequestContext.currentUser
        >)
        for (const table of [
            'agent_plugin_publication',
            'agent_resource_binding',
            'agent_plugin_package',
            'tenant_setting'
        ])
            await database.query(`DELETE FROM "${schema}"."${table}"`)
        await rm(source, { recursive: true, force: true })
        await writePipelineTemplateFixture(source)
        runtimeCall.mockClear()
        assistant.mockClear()
        manage.mockClear()
        ownership.assertUnmanaged.mockReset()
    })
    afterEach(() => jest.restoreAllMocks())
    afterAll(async () => {
        if (database?.isInitialized) {
            await database.query(`DROP SCHEMA "${schema}" CASCADE`)
            await database.destroy()
        }
        if (root) await rm(root, { recursive: true, force: true })
        resetConfig()
        setConfig(previousConfig)
    })
    const publish = (requestId: string = randomUUID()) => publication.publish(scope, { directory: 'draft', requestId })
    it('uses one scoped inventory for project discovery, preserves pinned versions and observes revocation on the next listing', async () => {
        const old = await publish()
        await writePipelineTemplateFixture(source, '2.0.0')
        const latest = await publish()
        const read = new ProjectPluginRead()
        const apps = new ListAgentProjectAppsHandler(installations)
        const types = new ListAgentPluginProjectTypesHandler(installations)
        const load = jest.spyOn(installations, 'installedCatalog')
        const repo = database.getRepository(AgentPluginPackage)
        const details = jest.spyOn(repo, 'find')
        const inventory = jest.spyOn(repo, 'createQueryBuilder')
        await apps.execute(new ListAgentProjectAppsQuery(false, read))
        await types.execute(new ListAgentPluginProjectTypesQuery(read))
        const templates = await listTemplates.execute(new ListAgentPipelineTemplatesQuery(undefined, false, read))
        expect(templates.map((entry) => entry.reference)).toEqual([latest.templates[0]])
        const resolved = await resources.resolve(latest.templates[0], undefined, read)
        expect(resolved.reference).toEqual(latest.templates[0])
        expect(load).not.toHaveBeenCalled()
        expect(inventory.mock.calls.filter(([alias]) => alias === 'pkg')).toHaveLength(1)
        expect(details).toHaveBeenCalledTimes(1)
        expect((await resources.resolve(old.templates[0], undefined, read)).reference).toEqual(old.templates[0])
        const all = await listTemplates.execute(
            new ListAgentPipelineTemplatesQuery(undefined, true, new ProjectPluginRead(true))
        )
        expect(all.map((item) => item.template.declaration.version).sort()).toEqual(['1.0.0', '2.0.0'])
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValueOnce(randomUUID())
        await expect(types.execute(new ListAgentPluginProjectTypesQuery(read))).rejects.toThrow()
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValueOnce(randomUUID())
        await expect(apps.execute(new ListAgentProjectAppsQuery(false, read))).rejects.toThrow()
        await plugins.setEnabled(latest.reference.bindingId, false)
        const next = new ProjectPluginRead(true)
        expect(await listTemplates.execute(new ListAgentPipelineTemplatesQuery(undefined, true, next))).toEqual([])
        await expect(resources.resolve(old.templates[0], undefined, next)).rejects.toThrow()
    })

    it('resolves organization precedence before restricting the project contributions', async () => {
        const receipt = await publish()
        const repo = database.getRepository(AgentPluginPackage)
        const pkg = await repo.findOneByOrFail({ id: receipt.packageId })
        const tenant = { ...pkg, id: randomUUID(), organizationId: null, digest: randomUUID() }
        await repo.save(tenant)
        const upgrade = {
            ...pkg,
            id: randomUUID(),
            digest: randomUUID(),
            createdAt: new Date(Date.now() + 60000),
            descriptor: {
                ...pkg.descriptor,
                pipelineTemplates: undefined,
                projectApps: undefined,
                extension: undefined
            }
        }
        await repo.save(upgrade)
        const current = await installations.projectCatalog(new ProjectPluginRead())
        expect(current.current.map((row) => row.pkg.descriptor.name)).not.toContain(pkg.descriptor.name)
        const versions = await installations.projectCatalog(new ProjectPluginRead(true))
        expect(versions.versions.packages.map((row) => row.id)).toContain(pkg.id)
        expect(versions.versions.packages.map((row) => row.id)).not.toContain(tenant.id)
        const elsewhere = jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(randomUUID())
        const other = await installations.projectCatalog(new ProjectPluginRead())
        expect(other.current.map((row) => row.pkg.id)).toContain(tenant.id)
        elsewhere.mockRestore()
    })

    it('manages historical versions, verifies files, retries copies and preserves edited destinations', async () => {
        const one = await publish()
        await writePipelineTemplateFixture(source, '2.0.0')
        const two = await publish()
        expect(
            (await listTemplates.execute(new ListAgentPipelineTemplatesQuery())).map(
                (v) => v.template.declaration.version
            )
        ).toEqual(['2.0.0'])
        expect(
            (await listTemplates.execute(new ListAgentPipelineTemplatesQuery(undefined, true)))
                .map((v) => v.template.declaration.version)
                .sort()
        ).toEqual(['1.0.0', '2.0.0'])
        const versions = await management.list()
        expect(versions.map((v) => v.declaration.version).sort()).toEqual(['1.0.0', '2.0.0'])
        expect(JSON.stringify(versions)).not.toContain(root)
        const input = {
            reference: one.templates[0],
            projectId: scope.context.projectId,
            xpertId: scope.xpertId,
            directory: 'copies/' + randomUUID()
        }
        await management.copy(input)
        await management.copy(input)
        const copied = join(root, 'workarea', input.directory, 'skills/example/produce.md')
        expect(await readFile(copied, 'utf8')).toContain('Produce')
        await writeFile(copied, 'User edit')
        await expect(management.copy(input)).rejects.toThrow()
        expect(await readFile(copied, 'utf8')).toBe('User edit')
        await expect(management.file(one.templates[0], '../private')).rejects.toThrow()
        ownership.assertUnmanaged.mockRejectedValueOnce(new ForbiddenException())
        await expect(management.copy({ ...input, directory: 'copies/' + randomUUID() })).rejects.toThrow()
        await plugins.setEnabled(two.reference.bindingId, false)
        expect((await management.list()).every((v) => !v.enabled)).toBe(true)
        expect(await listTemplates.execute(new ListAgentPipelineTemplatesQuery(undefined, true))).toEqual([])
        expect((await management.file(one.templates[0], 'skills/example/produce.md')).content).toContain('Produce')
        await expect(management.copy({ ...input, directory: 'copies/' + randomUUID() })).rejects.toThrow()
    })
    it('rejects a request ID owned by another publication context without exposing or changing its receipt', async () => {
        const one = await publish()
        const another = { ...scope, xpertId: randomUUID() }
        for (const action of [
            () => publication.status(another, one.requestId),
            () => publication.publish(another, { directory: 'draft', requestId: one.requestId })
        ]) {
            try {
                await action()
                throw Error('Expected rejection')
            } catch (error) {
                expect(error).toBeInstanceOf(ForbiddenException)
                if (!(error instanceof ForbiddenException)) throw error
                expect(error.getResponse()).toMatchObject({
                    code: 'PUBLICATION_REQUEST_CONTEXT_CONFLICT',
                    outcome: 'not_applied'
                })
            }
        }
        expect(await publication.status(scope, one.requestId)).toEqual(one)
        expect(await database.getRepository(AgentPluginPublication).count()).toBe(1)
    })
    it('keeps a shadowed tenant package out of organization version management', async () => {
        const receipt = await publish()
        const repository = database.getRepository(AgentPluginPackage)
        const original = await repository.findOneByOrFail({ digest: receipt.digest })
        await repository.save({ ...original, id: randomUUID(), organizationId: null })
        const versions = await management.list()
        expect(versions).toHaveLength(1)
        expect(versions[0].packageId).toBe(original.id)
        expect(versions[0].canManage).toBe(true)
        expect(await listTemplates.execute(new ListAgentPipelineTemplatesQuery(undefined, true))).toHaveLength(1)
    })
    it('does not expose managed version metadata or files across scopes or to non-administrators', async () => {
        const receipt = await publish()
        jest.spyOn(RequestContext, 'getOrganizationId')
            .mockReturnValueOnce(randomUUID())
            .mockReturnValueOnce(randomUUID())
        expect(await management.list()).toEqual([])
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({ role: { name: RolesEnum.VIEWER } } as ReturnType<
            typeof RequestContext.currentUser
        >)
        await expect(management.list()).rejects.toBeInstanceOf(ForbiddenException)
        await expect(management.file(receipt.templates[0], 'plugin.json')).rejects.toBeInstanceOf(ForbiddenException)
    })
    it('validates and publishes without executing adapters, persists a receipt and leaves no snapshot files', async () => {
        const capabilities = await validation.capabilities(scope.context, 'pipeline')
        expect(capabilities.schema).toHaveProperty('$schema')
        expect(capabilities.runtimeAdapters).toContainEqual({ kind: 'assistant_operation', ref: refs.initialOperation })
        const checked = await publication.validate(scope, 'draft')
        expect(checked).toMatchObject({ valid: true, issues: [], runtimeReadiness: 'not_checked' })
        expect(await database.getRepository(AgentPluginPackage).count()).toBe(0)
        const receipt = await publication.publish(scope, {
            directory: 'draft',
            requestId: randomUUID(),
            expectedDigest: checked.digest
        })
        expect(receipt).toMatchObject({
            status: 'published',
            digest: checked.digest,
            templates: [{ kind: 'pipeline_template', key: 'delivery' }]
        })
        expect(await publication.status(scope, receipt.requestId)).toEqual(receipt)
        expect(runtimeCall).not.toHaveBeenCalled()
        const staging = join(root, 'agent-plugin-publication-staging')
        for (const owner of await readdir(staging)) expect(await readdir(join(staging, owner))).toEqual([])
        expect(assistant).toHaveBeenCalled()
    })
    it('coalesces concurrent identical requests and preserves the exact receipt on retry', async () => {
        const requestId = randomUUID()
        const [one, two] = await Promise.all([publish(requestId), publish(requestId)])
        expect(two).toEqual(one)
        expect(await publish(requestId)).toEqual(one)
        expect(await database.getRepository(AgentPluginPackage).count()).toBe(1)
        expect(await database.getRepository(AgentResourceBinding).count()).toBe(1)
        expect(await database.getRepository(AgentPluginPublication).count()).toBe(1)
    })
    it('recovers a lost response with a new service and independent database connection', async () => {
        const requestId = randomUUID()
        const original = plugins.importStagedDirectory.bind(plugins)
        jest.spyOn(plugins, 'importStagedDirectory').mockImplementationOnce(async (...args) => {
            await original(...args)
            throw new Error('response lost after COMMIT')
        })
        await expect(publish(requestId)).rejects.toThrow('response lost')
        const fresh = await new DataSource({ ...database.options, synchronize: false }).initialize()
        try {
            const result = await makePublication(fresh).status(scope, requestId)
            expect(result.status).toBe('published')
            expect(await publish(requestId)).toEqual(result)
            if (result.status !== 'published') throw new Error('Expected committed receipt')
            expect(await resources.read(result.templates[0], 'skills/example/produce.md')).toContain('Produce')
        } finally {
            await fresh.destroy()
        }
    })
    it('rolls back package activation and receipt together, then resumes the same pending request', async () => {
        const requestId = randomUUID()
        const original = plugins.importStagedDirectory.bind(plugins)
        jest.spyOn(plugins, 'importStagedDirectory').mockImplementationOnce(
            (directory, provenance, activate, manager, hook) =>
                original(directory, provenance, activate, manager, async (transaction, pkg) => {
                    await hook(transaction, pkg)
                    throw new Error('transaction aborted')
                })
        )
        await expect(publish(requestId)).rejects.toThrow()
        expect(await publication.status(scope, requestId)).toMatchObject({ status: 'pending' })
        expect(await database.getRepository(AgentPluginPackage).count()).toBe(0)
        expect(await database.getRepository(AgentResourceBinding).count()).toBe(0)
        expect(await publish(requestId)).toMatchObject({ status: 'published' })
    })
    it('rejects reused request content and same-version content edits before replacing the selected package', async () => {
        const original = await publish()
        await writeFile(join(source, 'skills/example/produce.md'), 'Changed instructions')
        await expect(publish(original.requestId)).rejects.toMatchObject({
            response: { code: 'PUBLICATION_REQUEST_CONFLICT' }
        })
        await expect(publish()).rejects.toMatchObject({ response: { code: 'PIPELINE_TEMPLATE_VERSION_IMMUTABLE' } })
        expect(await database.getRepository(AgentPluginPackage).count()).toBe(1)
        expect(await resources.read(original.templates[0], 'skills/example/produce.md')).toContain('Produce')
    })
    it('pins historical resources across an upgrade and rejects modifications outside the declared form', async () => {
        const one = await publish()
        const installed = await resources.resolve(one.templates[0])
        const contribution = pipelineTemplateContribution(installed)
        const configuration = configureProjectPipelineFromForm(
            contribution.configurations[0],
            installed.template.form,
            {
                assistants: { assistant: { xpertId: scope.xpertId, appointmentId: randomUUID() } },
                parameters: {}
            }
        )
        await retainTemplate.execute(new RetainAgentPipelineTemplateCommand(one.templates[0], configuration))
        await writePipelineTemplateFixture(source, '2.0.0')
        await writeFile(join(source, 'skills/example/produce.md'), 'Version two instructions')
        const two = await publish()
        expect(two.templates[0].contentDigest).not.toBe(one.templates[0].contentDigest)
        expect(await resources.read(one.templates[0], 'skills/example/produce.md')).toContain('Produce')
        expect(await resources.read(two.templates[0], 'skills/example/produce.md')).toContain('Version two')
        const changed = structuredClone(configuration)
        if (changed.template.executionAuthority !== 'platform') throw new Error('platform template required')
        changed.template.edges = []
        await expect(
            retainTemplate.execute(new RetainAgentPipelineTemplateCommand(one.templates[0], changed))
        ).rejects.toMatchObject({
            response: { code: 'PIPELINE_TEMPLATE_CONFIGURATION_MISMATCH' }
        })
        changed.template = configuration.template
        changed.binding.parameters.extra = true
        await expect(
            retainTemplate.execute(new RetainAgentPipelineTemplateCommand(one.templates[0], changed))
        ).rejects.toThrow()
        await expect(resources.read(one.templates[0], 'app/brief.md')).rejects.toThrow()
    })
    it('rejects a stale validated digest and edits between snapshot passes', async () => {
        const checked = await publication.validate(scope, 'draft')
        await writeFile(join(source, 'extra'), 'new')
        await expect(
            publication.publish(scope, { directory: 'draft', requestId: randomUUID(), expectedDigest: checked.digest })
        ).rejects.toMatchObject({ response: { code: 'PUBLICATION_DIGEST_CHANGED' } })
        const original = snapshots.captureWorkareaPackage
        jest.spyOn(snapshots, 'captureWorkareaPackage').mockImplementationOnce(async (...args) => {
            const captured = await original(...args)
            await writeFile(join(source, 'extra'), 'changed between passes')
            return captured
        })
        await expect(publish()).rejects.toMatchObject({ response: { code: 'PUBLICATION_SOURCE_CHANGED' } })
        expect(await database.getRepository(AgentPluginPublication).count()).toBe(0)
    })
    it('rejects wrong actor, project/Assistant revocation and missing administrator role before importing', async () => {
        await expect(workarea.authorize(scope)).resolves.toEqual({
            projectId: scope.context.projectId,
            applicationKey: 'platform',
            projectTypeKey: 'general'
        })
        await expect(
            workarea.authorize({ ...scope, context: { ...scope.context, projectId: undefined } })
        ).rejects.toMatchObject({ response: { code: 'PIPELINE_PROJECT_CONTEXT_REQUIRED' } })
        const receipt = await publish()
        await expect(publication.status({ ...scope, xpertId: randomUUID() }, receipt.requestId)).rejects.toBeInstanceOf(
            ForbiddenException
        )
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(randomUUID())
        await expect(publish()).rejects.toBeInstanceOf(ForbiddenException)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(actor.userId)
        assistant.mockRejectedValueOnce(new ForbiddenException('revoked'))
        await expect(publish()).rejects.toBeInstanceOf(ForbiddenException)
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({ role: { name: RolesEnum.VIEWER } } as ReturnType<
            typeof RequestContext.currentUser
        >)
        await expect(publish()).rejects.toBeInstanceOf(ForbiddenException)
        expect(await database.getRepository(AgentPluginPackage).count()).toBe(1)
    })

    it('validates a native parallel fork/join file template without invoking its operations', async () => {
        const f = await writePipelineTemplateFixture(source)
        const nodes = f.pipeline.template.nodes
            .filter((node) => node.kind === 'work')
            .map((node) => ({
                ...node,
                operationRef: refs.initialOperation,
                inputBindings: { requirement: { from: 'subject' } }
            }))
        await f.put('app/pipeline.json', {
            ...f.pipeline,
            template: {
                ...f.pipeline.template,
                nodes: [
                    { key: 'fork', kind: 'fork', stageKey: 'produce' },
                    ...nodes,
                    {
                        key: 'join',
                        kind: 'join',
                        stageKey: 'review',
                        join: { mode: 'all_selected', accept: 'completed' }
                    },
                    { key: 'accepted', kind: 'terminal', stageKey: 'review', outcome: 'accepted' }
                ],
                edges: [
                    { from: 'fork', to: 'produce' },
                    { from: 'fork', to: 'review' },
                    { from: 'produce', to: 'join' },
                    { from: 'review', to: 'join' },
                    { from: 'join', to: 'accepted' }
                ],
                roundPolicy: { ...f.pipeline.template.roundPolicy, entryNodeKey: 'fork' }
            }
        })
        expect(await publication.validate(scope, 'draft')).toMatchObject({ valid: true, issues: [] })
        expect(await publish()).toMatchObject({ status: 'published' })
        expect(runtimeCall).not.toHaveBeenCalled()
    })
    it('rejects cross-organization reads, disabled sources and tampered immutable files', async () => {
        const receipt = await publish()
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(randomUUID())
        await expect(resources.resolve(receipt.templates[0])).rejects.toMatchObject({
            response: { code: 'TEMPLATE_VERSION_UNAVAILABLE' }
        })
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(actor.organizationId)
        await database.getRepository(AgentResourceBinding).update(receipt.reference.bindingId, { enabled: false })
        await expect(resources.resolve(receipt.templates[0])).rejects.toThrow()
        await database.getRepository(AgentResourceBinding).update(receipt.reference.bindingId, { enabled: true })
        const pkg = await database.getRepository(AgentPluginPackage).findOneByOrFail({ id: receipt.packageId })
        await writeFile(join(pkg.rootPath, 'skills/example/produce.md'), 'tampered')
        await expect(resources.read(receipt.templates[0], 'skills/example/produce.md')).rejects.toThrow()
        await expect(resources.resolve(receipt.templates[0], undefined, new ProjectPluginRead())).rejects.toThrow()
    })
    const legacy = process.env.AGENT_PLUGIN_LEGACY_FIXTURE
    ;(legacy ? it : it.skip)(
        'publishes the existing release-video package from workarea without rewriting its format',
        async () => {
            await rm(source, { recursive: true, force: true })
            await cp(legacy, source, { recursive: true })
            const checked = await publication.validate(scope, 'draft')
            expect(checked).toMatchObject({ valid: true, issues: [] })
            expect(await publish()).toMatchObject({ status: 'published', packageName: 'release-video', templates: [] })
        }
    )

    it.each([
        ['unknown-capability', 'EXTENSION_NOT_REGISTERED'],
        ['unknown-input', 'OPERATION_INPUT_UNKNOWN'],
        ['invalid-graph', 'invalid_pipeline_template']
    ])('reports a specific diagnostic for %s without running an adapter', async (kind, code) => {
        const f = await writePipelineTemplateFixture(source)
        const nodes = f.pipeline.template.nodes.map((node, index) =>
            index === 0 && 'inputBindings' in node
                ? {
                      ...node,
                      ...(kind === 'unknown-capability'
                          ? { operationRef: 'missing.operation@1' }
                          : {
                                inputBindings: { ...node.inputBindings, extra: { from: 'subject' } }
                            })
                  }
                : node
        )
        const template = { ...f.pipeline.template, ...(kind === 'invalid-graph' ? { edges: [] } : { nodes }) }
        await f.put('app/pipeline.json', { ...f.pipeline, template })
        const result = await publication.validate(scope, 'draft')
        expect(result.valid).toBe(false)
        expect(result.issues).toEqual(expect.arrayContaining([expect.objectContaining({ code })]))
        expect(runtimeCall).not.toHaveBeenCalled()
    })
    it('fails publication for partial parser diagnostics and unavailable runtime adapters', async () => {
        await writeFile(join(source, 'app/sop.json'), '{"schemaVersion":99}')
        await expect(publish()).rejects.toMatchObject({
            response: {
                code: 'PUBLICATION_VALIDATION_FAILED',
                issues: expect.arrayContaining([
                    { code: 'invalid_pipeline_template', path: ['app/sop.json'] },
                    expect.objectContaining({ code: 'invalid_literal', path: ['app/sop.json', 'schemaVersion'] })
                ])
            }
        })
        await writePipelineTemplateFixture(source)
        adapters.remove(actor.organizationId, 'test-host')
        const checked = await publication.validate(scope, 'draft')
        expect(checked.valid).toBe(false)
        expect(checked.issues.some(({ code }) => code === 'PIPELINE_RUNTIME_ADAPTER_UNAVAILABLE')).toBe(true)
        expect(await database.getRepository(AgentPluginPackage).count()).toBe(0)
    })
})

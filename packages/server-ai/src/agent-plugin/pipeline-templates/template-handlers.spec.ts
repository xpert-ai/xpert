jest.mock('../installations/agent-plugin-installations.service', () => ({
    AgentPluginInstallationsService: class {}
}))
jest.mock('../packages/agent-plugin-storage-error', () => ({ assertAgentPluginStorage: jest.fn() }))
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CommandBus, CqrsModule, QueryBus } from '@nestjs/cqrs'
import { Test, type TestingModule } from '@nestjs/testing'
import { configureProjectPipelineFromForm, type AgentPipelineTemplateReference } from '@xpert-ai/contracts'
import { AgentPluginInstallationsService } from '../installations/agent-plugin-installations.service'
import { importedPluginBinding } from '../catalog/installed-plugin-catalog'
import { parseAgentPlugin, type PortablePlugin } from '../packages/agent-plugin-parser'
import { assertAgentPluginStorage } from '../packages/agent-plugin-storage-error'
import { CommandHandlers } from './commands/handlers'
import { RetainAgentPipelineTemplateCommand } from './commands/retain-pipeline-template.command'
import { QueryHandlers } from './queries/handlers'
import { ListAgentPipelineTemplatesQuery } from './queries/list-pipeline-templates.query'
import { AgentPipelineTemplateResources } from './template-resources.service'
import { pipelineTemplateContribution } from './template-contribution'
import { writePipelineTemplateFixture } from './template-fixture'

describe('Pipeline template command and query handlers', () => {
    const tenantId = randomUUID(),
        organizationId = randomUUID()
    const installations = {
        reference: jest.fn(),
        retainReference: jest.fn(),
        installedCatalog: jest.fn(),
        pipelineTemplateInventory: jest.fn()
    }
    let descriptor: PortablePlugin, module: TestingModule, commands: CommandBus, queries: QueryBus
    const packageVersion = (version = '1.0.0', organization = organizationId) => {
        const content = structuredClone(descriptor)
        content.pipelineTemplates![0].declaration.version = version
        return {
            id: randomUUID(),
            tenantId,
            organizationId: organization,
            createdAt: new Date(),
            digest: 'a'.repeat(64),
            descriptor: content
        }
    }
    let pkg: ReturnType<typeof packageVersion>, reference: AgentPipelineTemplateReference
    beforeAll(async () => {
        const root = await mkdtemp(join(tmpdir(), 'pipeline-handlers-'))
        try {
            await writePipelineTemplateFixture(root)
            descriptor = await parseAgentPlugin(root)
        } finally {
            await rm(root, { recursive: true, force: true })
        }
    })
    beforeEach(async () => {
        jest.resetAllMocks()
        pkg = packageVersion()
        const binding = importedPluginBinding(pkg)
        reference = {
            kind: 'pipeline_template',
            bindingId: binding.id,
            version: binding.version,
            digest: pkg.digest,
            key: 'delivery',
            contentDigest: descriptor.pipelineTemplates![0].contentDigest
        }
        installations.reference.mockResolvedValue({ pkg })
        installations.installedCatalog.mockResolvedValue([{ pkg, binding }])
        installations.pipelineTemplateInventory.mockResolvedValue({ packages: [], bindings: [] })
        module = await Test.createTestingModule({
            imports: [CqrsModule],
            providers: [
                ...CommandHandlers,
                ...QueryHandlers,
                AgentPipelineTemplateResources,
                { provide: AgentPluginInstallationsService, useValue: installations }
            ]
        }).compile()
        await module.init()
        commands = module.get(CommandBus)
        queries = module.get(QueryBus)
    })
    afterEach(() => module?.close())

    const configuration = () => {
        const template = descriptor.pipelineTemplates![0]
        const contribution = pipelineTemplateContribution({ packageName: descriptor.name, template, reference })
        return configureProjectPipelineFromForm(contribution.configurations[0], template.form, {
            assistants: { assistant: { xpertId: randomUUID(), appointmentId: randomUUID() } },
            parameters: {}
        })
    }
    const retain = () => commands.execute(new RetainAgentPipelineTemplateCommand(reference))

    it('retains the exact verified version with a valid form configuration through CommandBus', async () => {
        installations.retainReference.mockImplementation(async () => {
            expect(assertAgentPluginStorage).toHaveBeenCalledWith(pkg)
        })
        await commands.execute(new RetainAgentPipelineTemplateCommand(reference, configuration()))
        expect(installations.retainReference).toHaveBeenCalledWith({
            bindingId: reference.bindingId,
            version: reference.version
        })
    })
    it('allows retaining a verified reference without a project configuration', async () => {
        await retain()
        expect(installations.retainReference).toHaveBeenCalledTimes(1)
    })
    it.each(['unavailable', 'digest', 'component'])('rejects %s versions before retaining', async (failure) => {
        if (failure === 'unavailable') installations.reference.mockResolvedValue(null)
        else if (failure === 'digest') pkg.digest = 'b'.repeat(64)
        else pkg.descriptor.pipelineTemplates = []
        await expect(retain()).rejects.toThrow()
        expect(installations.retainReference).not.toHaveBeenCalled()
    })
    it.each(['graph', 'parameter'])('rejects an undeclared %s change before retaining', async (failure) => {
        const changed = configuration()
        if (changed.template.executionAuthority !== 'platform') throw new Error('platform template required')
        if (failure === 'graph') changed.template.edges = []
        else changed.binding.parameters.extra = true
        await expect(
            commands.execute(new RetainAgentPipelineTemplateCommand(reference, changed))
        ).rejects.toMatchObject({
            response: { code: 'PIPELINE_TEMPLATE_CONFIGURATION_MISMATCH' }
        })
        expect(installations.retainReference).not.toHaveBeenCalled()
    })
    it('does not retain packages whose stored files fail verification', async () => {
        jest.mocked(assertAgentPluginStorage).mockRejectedValueOnce(new Error('unavailable files'))
        await expect(retain()).rejects.toThrow('unavailable files')
        expect(installations.retainReference).not.toHaveBeenCalled()
    })
    it('preserves a revocation reported by the retention owner', async () => {
        installations.retainReference.mockRejectedValueOnce(new Error('revoked'))
        await expect(retain()).rejects.toThrow('revoked')
    })
    it('resolves an exact version through QueryBus without following the current catalog', async () => {
        expect(await queries.execute(new ListAgentPipelineTemplatesQuery(reference))).toEqual([
            expect.objectContaining({ reference })
        ])
        expect(installations.installedCatalog).not.toHaveBeenCalled()
    })
    it('lists enabled current templates without loading historical versions', async () => {
        const disabled = packageVersion()
        installations.installedCatalog.mockResolvedValue([
            { pkg, binding: importedPluginBinding(pkg) },
            { pkg: disabled, binding: { ...importedPluginBinding(disabled), enabled: false } }
        ])
        expect(await queries.execute(new ListAgentPipelineTemplatesQuery())).toEqual([
            expect.objectContaining({ reference })
        ])
        expect(installations.pipelineTemplateInventory).not.toHaveBeenCalled()
    })
    it('includes historical versions once while preserving scope and disabled bindings', async () => {
        const old = packageVersion('0.9.0'),
            otherScope = packageVersion('0.8.0', randomUUID())
        const disabled = packageVersion('0.7.0')
        installations.pipelineTemplateInventory.mockResolvedValue({
            packages: [pkg, old, otherScope, disabled],
            bindings: [{ ...importedPluginBinding(disabled), enabled: false }]
        })
        expect(await queries.execute(new ListAgentPipelineTemplatesQuery(undefined, true))).toEqual([
            expect.objectContaining({ reference }),
            expect.objectContaining({
                reference: expect.objectContaining({ bindingId: importedPluginBinding(old).id })
            })
        ])
    })
    it('propagates catalog access denial', async () => {
        installations.installedCatalog.mockRejectedValueOnce(new Error('access denied'))
        await expect(queries.execute(new ListAgentPipelineTemplatesQuery())).rejects.toThrow('access denied')
        expect(installations.pipelineTemplateInventory).not.toHaveBeenCalled()
    })
})

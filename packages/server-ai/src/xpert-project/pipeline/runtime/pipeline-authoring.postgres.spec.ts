jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
// This isolated service-runtime fixture has no live chat threads; full API compilation checks the real service.
jest.mock('../../../xpert-agent-execution/agent-execution.service', () => ({ XpertAgentExecutionService: class {} }))
jest.mock('../../../chat-conversation/thread-run-control.service', () => ({ ThreadRunControlService: class {} }))
import { z } from 'zod/v3'
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Table } from 'typeorm'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { ModuleRef } from '@nestjs/core'
import {
    RequestContext,
    ProjectPipelineContributionRegistry,
    ProjectPipelineRuntimeAdapterRegistry,
    type IAgentMiddlewareContext
} from '@xpert-ai/plugin-sdk'
import {
    RolesEnum,
    WorkflowNodeTypeEnum,
    agentPluginPublicationReceiptSchema,
    agentPipelineTemplateReferenceSchema
} from '@xpert-ai/contracts'
import { getConfig, setConfig, resetConfig } from '@xpert-ai/server-config'
import { TenantSetting } from '@xpert-ai/server-core'
import { managedPipelineFixture } from './testing/pipeline-managed.fixture'
import { AgentPluginPackage, AgentResourceBinding } from '../../../agent-plugin/persistence/agent-plugin.entity'
import { AgentPluginPublication } from '../../../agent-plugin/persistence/agent-plugin-publication.entity'
import { AgentPluginService } from '../../../agent-plugin/packages/agent-plugin.service'
import { AgentPluginInstallationsService } from '../../../agent-plugin/installations/agent-plugin-installations.service'
import { AgentPluginConnectorService } from '../../../agent-plugin/connectors/agent-plugin-connector.service'
import { PluginResourceInstallerService } from '../../../plugin-resource/installation/plugin-resource-installer.service'
import { AgentPluginPublicationService } from '../../../agent-plugin/publication/publication.service'
import { PipelinePublicationWorkarea } from '../../../agent-plugin/publication/publication-workarea.service'
import { AgentPipelineTemplateResources } from '../../../agent-plugin/pipeline-templates/template-resources.service'
import { RetainAgentPipelineTemplateHandler } from '../../../agent-plugin/pipeline-templates/commands/handlers/retain-pipeline-template.handler'
import { ListAgentPipelineTemplatesHandler } from '../../../agent-plugin/pipeline-templates/queries/handlers/list-pipeline-templates.handler'
import { AgentPipelineTemplateValidation } from '../../../agent-plugin/pipeline-templates/template-validation.service'
import { ListAgentPipelineTemplatesQuery } from '../../../agent-plugin/pipeline-templates/queries/index'
import { RetainAgentPipelineTemplateCommand } from '../../../agent-plugin/pipeline-templates/commands/index'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import { XpertProjectTypeService } from '../../services/project-type.service'
import { ProjectPipelineCatalogService } from '../configuration/pipeline-catalog.service'
import { ProjectPipelineBindingsService } from '../configuration/pipeline-bindings.service'
import { ProjectPipelineAssistantBridgeService } from './pipeline-assistant-bridge.service'
import { PipelineAuthoringMiddleware } from '../../plugins/pipeline-authoring/pipeline-authoring.middleware'
import { createStartPipelineTool } from '../../plugins/project-tasks/tools/pipeline'
import { VolumeHandle } from '../../../shared/volume/volume'
import { XpertWorkAreaResolver } from '../../../shared/volume/work-area'
import {
    ProjectPipelineBindingEntity,
    ProjectPipelineDefinitionEntity,
    ProjectPipelineRunEntity
} from '../persistence/pipeline.entity'

const projectPipelineConfigureReceiptSchema = z
    .object({ bindingId: z.string().uuid(), revision: z.number(), definitionDigest: z.string() })
    .passthrough()
const projectPipelineStartReceiptSchema = z.object({ runId: z.string().uuid() }).passthrough()
const suite = process.env.XPERT_PIPELINE_TEST_DATABASE_URL ? describe : describe.skip
suite('Published file template -> Assistant tools -> native parallel runtime', () => {
    const f = managedPipelineFixture()
    let root: string
    const previousConfig = getConfig()
    afterEach(async () => {
        jest.restoreAllMocks()
        if (root) await rm(root, { recursive: true, force: true })
        resetConfig()
        setConfig(previousConfig)
    })
    it('publishes, binds idempotently, starts, then upgrades without changing an active run’s resource version', async () => {
        const database = f.db
        const qr = database.createQueryRunner()
        try {
            for (const type of [AgentPluginPackage, AgentResourceBinding, AgentPluginPublication, TenantSetting])
                await qr.createTable(Table.create(database.getMetadata(type), database.driver), true)
        } finally {
            await qr.release()
        }
        root = await realpath(await mkdtemp(join(tmpdir(), 'pipeline-authoring-e2e-')))
        const files = join(root, 'workarea')
        const directory = join(files, 'sop')
        await mkdir(directory, { recursive: true })
        setConfig({
            assetOptions: { ...previousConfig.assetOptions, dataPath: root, agentPluginPath: join(root, 'packages') }
        })
        const actor = f.context.actor
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(actor.tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(actor.organizationId)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(actor.userId)
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({
            id: actor.userId,
            role: { name: RolesEnum.ADMIN }
        } as ReturnType<typeof RequestContext.currentUser>)
        const access = Object.assign(
            Object.create(ProjectAccessRuntimeService.prototype) as ProjectAccessRuntimeService,
            f.access
        )
        const project = { canManage: true, assistantIds: [], applicationKey: 'platform', projectTypeKey: 'general' }
        f.access.listReadable.mockResolvedValue([project])
        const volume = new VolumeHandle(
            { tenantId: actor.tenantId, catalog: 'projects', projectId: f.context.projectId },
            files,
            files,
            'http://localhost'
        )
        const areas = Object.assign(Object.create(XpertWorkAreaResolver.prototype) as XpertWorkAreaResolver, {
            resolve: async () => ({ volume, defaultPath: { relativePath: '' } })
        })
        const installations = new AgentPluginInstallationsService(
            database.getRepository(AgentPluginPackage),
            database.getRepository(AgentResourceBinding),
            Object.create(PluginResourceInstallerService.prototype) as PluginResourceInstallerService,
            Object.create(AgentPluginConnectorService.prototype) as AgentPluginConnectorService
        )
        const resources = new AgentPipelineTemplateResources(installations)
        const retainTemplate = new RetainAgentPipelineTemplateHandler(resources, installations)
        const listTemplates = new ListAgentPipelineTemplatesHandler(resources, installations)
        const commandBus = f.module.get(CommandBus)
        jest.spyOn(commandBus, 'execute').mockImplementation(async (command: object) => {
            if (command instanceof RetainAgentPipelineTemplateCommand) return retainTemplate.execute(command)
            return undefined
        })
        const queries = Object.assign(Object.create(QueryBus.prototype) as QueryBus, {
            execute: async (query: object) =>
                query instanceof ListAgentPipelineTemplatesQuery ? listTemplates.execute(query) : []
        })
        const workarea = new PipelinePublicationWorkarea(areas, access, commandBus, { assertUnmanaged: jest.fn() })
        const validation = new AgentPipelineTemplateValidation(
            access,
            f.module.get(ProjectPipelineContributionRegistry),
            f.module.get(ProjectPipelineRuntimeAdapterRegistry)
        )
        const publications = new AgentPluginPublicationService(
            database.getRepository(AgentPluginPublication),
            workarea,
            validation,
            new AgentPluginService(
                database.getRepository(AgentPluginPackage),
                database.getRepository(AgentResourceBinding),
                f.module.get(ModuleRef)
            )
        )
        const bindings = Object.assign(
            Object.create(ProjectPipelineBindingsService.prototype) as ProjectPipelineBindingsService,
            {
                get: async (_context: object, id: string) => {
                    const binding = await database.getRepository(ProjectPipelineBindingEntity).findOneByOrFail({ id })
                    const definition = await database
                        .getRepository(ProjectPipelineDefinitionEntity)
                        .findOneByOrFail({ id: binding.definitionId })
                    return {
                        id,
                        configuration: {
                            schemaVersion: 1,
                            template: definition.definition,
                            binding: binding.configuration
                        }
                    }
                }
            }
        )
        const catalog = new ProjectPipelineCatalogService(
            access,
            f.module.get(ProjectPipelineContributionRegistry),
            f.start,
            f.module.get(ProjectPipelineAssistantBridgeService),
            bindings,
            f.runtimeFixture.bridge,
            queries,
            commandBus,
            Object.create(XpertProjectTypeService.prototype) as XpertProjectTypeService
        )
        const context: IAgentMiddlewareContext = {
            ...actor,
            projectId: f.context.projectId,
            xpertId: f.assistantId,
            conversationId: randomUUID(),
            executionId: randomUUID(),
            callerType: 'project_agent',
            agentKey: 'planner',
            threadId: 'thread',
            tools: new Map(),
            node: {
                id: 'authoring',
                key: 'authoring',
                title: 'Authoring',
                type: WorkflowNodeTypeEnum.MIDDLEWARE,
                provider: 'pipeline-authoring'
            },
            runtime: {
                wrapWorkflowNodeExecution: async () => {
                    throw new Error('unused')
                },
                createModelClient: async () => {
                    throw new Error('unused')
                }
            }
        }
        const tools = new PipelineAuthoringMiddleware(
            publications,
            workarea,
            resources,
            validation,
            catalog
        ).createMiddleware({}, context).tools
        const invoke = (name: string, input: object) =>
            tools.find((tool) => tool.name === name).invoke({ changeSummary: '验收声明式流水线', ...input })
        const write = async (version: string, instructions: string) => {
            const configuration = structuredClone(f.configuration)
            configuration.template.key = 'agent-plugin:neutral-sop:assessment'
            configuration.template.version = version
            configuration.binding.templateRef = `${configuration.template.key}@${version}`
            const put = (name: string, data: object | string) =>
                writeFile(join(directory, name), typeof data === 'string' ? data : JSON.stringify(data))
            await put('plugin.json', {
                $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
                name: 'neutral-sop',
                version,
                extensions: { xpertai: { version: 4, pipelineTemplates: [{ key: 'assessment', path: 'sop.json' }] } }
            })
            await put('sop.json', {
                schemaVersion: 1,
                key: 'assessment',
                version,
                title: 'Parallel assessment',
                projectTypes: configuration.template.projectTypes,
                pipeline: 'pipeline.json',
                form: 'form.json',
                resources: ['instructions.md']
            })
            await put('pipeline.json', configuration)
            await put('form.json', {
                templateRef: configuration.binding.templateRef,
                description: { en_US: 'Parallel assessment' },
                assistantSlots: [],
                parameters: []
            })
            await put('instructions.md', instructions)
            return configuration.binding.templateRef
        }
        const templateRef = await write('1.0.0', 'original instructions')
        expect(await invoke('project_pipeline_validate', { directory: 'sop' })).toMatchObject({
            valid: true,
            issues: []
        })
        const receipt = agentPluginPublicationReceiptSchema.parse(
            await invoke('project_pipeline_publish', { directory: 'sop', requestId: randomUUID() })
        )
        const configurationInput = {
            requestId: randomUUID(),
            contributionKey: `agent-pipeline:${receipt.reference.bindingId}:assessment`,
            templateRef,
            reference: receipt.templates[0],
            appointmentIds: {},
            parameters: {}
        }
        const bound = projectPipelineConfigureReceiptSchema.parse(
            await invoke('project_pipeline_configure', configurationInput)
        )
        expect(await invoke('project_pipeline_configure', configurationInput)).toEqual(bound)
        const startTool = createStartPipelineTool(context, bindings, f.start, () => access.assertEdit(f.context))
        const run = projectPipelineStartReceiptSchema.parse(
            await startTool.invoke({ bindingId: bound.bindingId, context: 'document', requestId: randomUUID() })
        )
        const nextRef = await write('2.0.0', 'new version instructions')
        const next = agentPluginPublicationReceiptSchema.parse(
            await invoke('project_pipeline_publish', { directory: 'sop', requestId: randomUUID() })
        )
        const nextBinding = projectPipelineConfigureReceiptSchema.parse(
            await invoke('project_pipeline_configure', {
                ...configurationInput,
                requestId: randomUUID(),
                contributionKey: `agent-pipeline:${next.reference.bindingId}:assessment`,
                templateRef: nextRef,
                reference: next.templates[0]
            })
        )
        expect(nextBinding.bindingId).not.toBe(bound.bindingId)
        const observed: string[] = []
        f.execute.mockImplementation(async (operation) => {
            const reference = agentPipelineTemplateReferenceSchema.parse(operation.parameters.pipelineTemplate)
            observed.push(await resources.read(reference, 'instructions.md'))
            return { status: 'succeeded', receiptKey: operation.idempotencyKey, outputs: {} }
        })
        const operations = await f.operations()
        expect(operations).toHaveLength(2)
        for (const operation of operations) await f.runner.run(f.context, operation.id)
        const policy = (await f.operations()).find((operation) => operation.kind === 'policy')
        expect(policy).toBeDefined()
        await f.runner.run(f.context, policy.id)
        expect(observed).toEqual(['original instructions', 'original instructions'])
        expect(await database.getRepository(ProjectPipelineRunEntity).findOneByOrFail({ id: run.runId })).toMatchObject(
            { state: 'completed' }
        )
        expect(await resources.read(next.templates[0], 'instructions.md')).toBe('new version instructions')
    })
})

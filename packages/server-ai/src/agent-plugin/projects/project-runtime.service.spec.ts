jest.mock('../installations/agent-plugin-installations.service', () => ({ AgentPluginInstallationsService: class {} }))
jest.mock('../../xpert-project/services/project-access-runtime.service', () => ({
    ProjectAccessRuntimeService: class {}
}))
jest.mock('./project-subject', () => ({ AgentProjectSubject: class {} }))
jest.mock('../packages/agent-plugin-storage-error', () => ({ assertAgentPluginStorage: jest.fn() }))
import { randomUUID } from 'node:crypto'
import { Test } from '@nestjs/testing'
import { QueryBus } from '@nestjs/cqrs'
import type { ProjectPipelineAssistantContext } from '@xpert-ai/plugin-sdk'
import type { ProjectPipelineOperationReceipt } from '@xpert-ai/contracts'
import { AgentPluginInstallationsService } from '../installations/agent-plugin-installations.service'
import { ProjectAccessRuntimeService } from '../../xpert-project/services/project-access-runtime.service'
import { ReadProjectPipelineOperationQuery } from '../../xpert-project/queries/index'
import { AgentProjectSubject } from './project-subject'
import { AgentProjectRuntime } from './project-runtime.service'
import { AgentPipelineTemplateResources } from '../pipeline-templates/template-resources.service'

async function fixture() {
    const c: ProjectPipelineAssistantContext = {
        actor: { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() },
        projectId: randomUUID(),
        work: {
            instanceId: randomUUID(),
            runId: randomUUID(),
            roundId: randomUUID(),
            nodeInstanceId: randomUUID(),
            operationId: randomUUID(),
            inputDigest: 'a'.repeat(64),
            generation: 1
        },
        idempotencyKey: 'key',
        context: { brief: 'brief.md' },
        parameters: { agentProjectApp: { bindingId: randomUUID(), version: '1', key: 'app', digest: 'b'.repeat(64) } },
        inputs: {},
        subjects: [{ resolverRef: 'example@1', objectKey: 'subject', version: '1', digest: 'a'.repeat(64) }],
        executor: {
            xpertId: randomUUID(),
            workspaceId: randomUUID(),
            publishedVersion: '1',
            executionId: randomUUID(),
            conversationId: randomUUID()
        }
    }
    const { executor, ...context } = c
    const operation = {
        id: c.work.operationId,
        nodeKey: 'research',
        context,
        executor: null,
        active: true,
        receipt: null as ProjectPipelineOperationReceipt | null
    }
    const queries = { execute: jest.fn(async () => operation) }
    const installations = {
        reference: jest.fn(async () => ({
            pkg: {
                digest: 'b'.repeat(64),
                descriptor: {
                    name: 'example',
                    projectApps: [
                        { declaration: { key: 'app', projectType: { key: 'test' }, stages: { research: {} } } }
                    ]
                }
            }
        }))
    }
    const reference = {
        kind: 'pipeline_template' as const,
        bindingId: randomUUID(),
        version: '1',
        digest: 'b'.repeat(64),
        contentDigest: 'c'.repeat(64),
        key: 'delivery'
    }
    const templates = {
        resolve: jest.fn(async () => ({
            reference,
            template: {
                declaration: { stages: { research: {} } },
                configuration: { template: { projectTypes: [{ applicationKey: 'existing', projectTypeKey: 'test' }] } }
            },
            pkg: {}
        }))
    }
    const project = { applicationKey: 'agent-plugin/example:app', projectTypeKey: 'test' }
    const module = await Test.createTestingModule({
        providers: [
            AgentProjectRuntime,
            { provide: AgentPipelineTemplateResources, useValue: templates },
            { provide: QueryBus, useValue: queries },
            { provide: AgentPluginInstallationsService, useValue: installations },
            {
                provide: ProjectAccessRuntimeService,
                useValue: {
                    assertEdit: async () => project
                }
            },
            { provide: AgentProjectSubject, useValue: { checkCurrent: async () => true } }
        ]
    }).compile()
    return {
        module,
        store: module.get(AgentProjectRuntime),
        c,
        operation,
        executor,
        queries,
        project,
        templates,
        reference
    }
}

describe('Agent Plugin reuses Pipeline persistence', () => {
    let f: Awaited<ReturnType<typeof fixture>>
    beforeEach(async () => {
        f = await fixture()
    })
    afterEach(async () => {
        await f?.module.close()
    })
    it('prepares a declared stage before Assistant intent exists without registering another record', async () => {
        expect(await f.store.begin(f.c)).toEqual({ stage: 'research' })
        expect(await f.store.begin(f.c)).toEqual({ stage: 'research' })
        expect(f.queries.execute).toHaveBeenCalledWith(
            new ReadProjectPipelineOperationQuery(f.c, f.c.work.operationId, 'edit')
        )
    })
    it('uses the exact template in an existing project type and rejects mixed sources', async () => {
        f.c.parameters = { pipelineTemplate: f.reference }
        f.operation.context.parameters = f.c.parameters
        f.project.applicationKey = 'existing'
        expect(await f.store.begin(f.c)).toEqual({ stage: 'research' })
        expect(f.templates.resolve).toHaveBeenCalledWith(f.reference, f.c.executor.workspaceId)
        f.project.applicationKey = 'wrong'
        await expect(f.store.begin(f.c)).rejects.toMatchObject({ response: { code: 'PIPELINE_APP_BINDING_MISMATCH' } })
        await expect(f.store.source({ pipelineTemplate: f.reference, agentProjectApp: {} })).rejects.toMatchObject({
            response: { code: 'STAGE_SOURCE_AMBIGUOUS' }
        })
    })
    it('reconstructs execution context and result from the existing operation', async () => {
        f.operation.executor = f.executor
        f.operation.active = false
        const result = await f.store.stage(f.c, f.c.work.operationId, 'read')
        expect(result).toMatchObject({ context: f.c, stage: 'research', active: false, result: null })
    })
    it('rejects altered operation inputs and superseded execution', async () => {
        await expect(f.store.begin({ ...f.c, work: { ...f.c.work, runId: randomUUID() } })).rejects.toThrow()
        f.operation.active = false
        await expect(f.store.begin(f.c)).rejects.toThrow()
    })

    it('reads the existing result reference without another evidence record', async () => {
        f.operation.executor = f.executor
        const result = {
            resolverRef: 'example@1',
            objectKey: f.c.work.operationId,
            version: '1',
            digest: 'c'.repeat(64)
        }
        f.operation.receipt = { status: 'succeeded', receiptKey: f.c.work.operationId, outputs: { result } }
        expect((await f.store.stage(f.c, f.c.work.operationId, 'read')).result).toEqual(result)
    })

    it('does not confuse an unprepared execution with a readable historical stage', async () => {
        await expect(f.store.stage(f.c, f.c.work.operationId, 'read')).rejects.toMatchObject({
            response: expect.objectContaining({ code: 'EXECUTOR_SCOPE_MISMATCH' })
        })
    })

    it('checks the Project application binding before accepting stage context', async () => {
        f.project.applicationKey = 'agent-plugin/other:app'
        await expect(f.store.begin(f.c)).rejects.toMatchObject({
            response: expect.objectContaining({ code: 'PIPELINE_APP_BINDING_MISMATCH' })
        })
        expect(f.queries.execute).not.toHaveBeenCalled()
    })

    it('distinguishes an undeclared stage from a stopped execution', async () => {
        f.operation.nodeKey = 'undeclared'
        await expect(f.store.begin(f.c)).rejects.toMatchObject({
            response: expect.objectContaining({ code: 'STAGE_NOT_DECLARED' })
        })
        f.operation.nodeKey = 'research'
        f.operation.active = false
        await expect(f.store.begin(f.c)).rejects.toMatchObject({
            response: expect.objectContaining({ code: 'STAGE_NOT_ACTIVE' })
        })
    })

    it('rereads current operation validity instead of trusting a previous read', async () => {
        f.operation.executor = f.executor
        const row = await f.store.stage(f.c, f.c.work.operationId)
        f.operation.active = false
        await expect(f.store.assertActive(row, f.c)).rejects.toMatchObject({
            response: expect.objectContaining({ code: 'STAGE_NOT_ACTIVE' })
        })
        expect(f.queries.execute).toHaveBeenCalledTimes(2)
    })
})

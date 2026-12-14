jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { Test } from '@nestjs/testing'
import { BadRequestException, ForbiddenException, ConflictException } from '@nestjs/common'
import { GraphInterrupt } from '@langchain/langgraph'
import { TaskControlRejected } from '@xpert-ai/server-core'
import { randomUUID } from 'node:crypto'
import { WorkflowNodeTypeEnum, isUserAddableAgentMiddleware } from '@xpert-ai/contracts'
import type { IAgentMiddlewareContext } from '@xpert-ai/plugin-sdk'
import { AgentPluginPublicationService } from '../../../agent-plugin/publication/publication.service'
import { PipelinePublicationWorkarea } from '../../../agent-plugin/publication/publication-workarea.service'
import { AgentPipelineTemplateResources } from '../../../agent-plugin/pipeline-templates/template-resources.service'
import { AgentPipelineTemplateValidation } from '../../../agent-plugin/pipeline-templates/template-validation.service'
import { ProjectPipelineCatalogService } from '../../pipeline/configuration/pipeline-catalog.service'
import { PipelineAuthoringMiddleware, PIPELINE_AUTHORING_TOOLS } from './pipeline-authoring.middleware'

async function fixture() {
    const publications = { publish: jest.fn(), validate: jest.fn(), status: jest.fn() }
    const workarea = { authorize: jest.fn() }
    const resources = { resolve: jest.fn(), read: jest.fn() }
    const validation = { capabilities: jest.fn() }
    const catalog = {
        list: jest.fn().mockResolvedValue({ items: [], assistants: [], runtimeBindings: [] }),
        configure: jest.fn()
    }
    const module = await Test.createTestingModule({
        providers: [
            PipelineAuthoringMiddleware,
            { provide: AgentPluginPublicationService, useValue: publications },
            { provide: PipelinePublicationWorkarea, useValue: workarea },
            { provide: AgentPipelineTemplateResources, useValue: resources },
            { provide: AgentPipelineTemplateValidation, useValue: validation },
            { provide: ProjectPipelineCatalogService, useValue: catalog }
        ]
    }).compile()
    const strategy = module.get(PipelineAuthoringMiddleware)
    const context: IAgentMiddlewareContext = {
        tenantId: randomUUID(),
        organizationId: randomUUID(),
        userId: randomUUID(),
        projectId: randomUUID(),
        xpertId: randomUUID(),
        conversationId: randomUUID(),
        executionId: randomUUID(),
        callerType: 'project_agent',
        agentKey: 'assistant',
        threadId: 'thread',
        node: {
            id: 'authoring',
            type: WorkflowNodeTypeEnum.MIDDLEWARE,
            provider: 'pipeline-authoring',
            key: 'authoring',
            title: 'Authoring'
        },
        tools: new Map(),
        runtime: {
            wrapWorkflowNodeExecution: async () => {
                throw new Error('unused')
            },
            createModelClient: async () => {
                throw new Error('unused')
            }
        }
    }
    const middleware = strategy.createMiddleware({}, context)
    const invoke = (name: (typeof PIPELINE_AUTHORING_TOOLS)[number], input: object) =>
        middleware.tools.find((tool) => tool.name === name).invoke({ changeSummary: '处理流水线', ...input })
    return { module, strategy, middleware, context, publications, workarea, resources, validation, catalog, invoke }
}
describe('configurable platform Pipeline authoring tools', () => {
    let f: Awaited<ReturnType<typeof fixture>>
    beforeEach(async () => {
        f = await fixture()
    })
    afterEach(async () => {
        await f.module.close()
    })
    it('resolves explicit DI and exposes six addable tools without imposing a call sequence', async () => {
        expect(isUserAddableAgentMiddleware(f.strategy.meta)).toBe(true)
        expect(f.middleware.tools.map((tool) => tool.name)).toEqual([...PIPELINE_AUTHORING_TOOLS])
        const requestId = randomUUID()
        f.publications.publish.mockResolvedValue({ status: 'published', requestId })
        expect(await f.invoke('project_pipeline_publish', { directory: 'sops/example', requestId })).toMatchObject({
            status: 'published'
        })
        expect(f.publications.validate).not.toHaveBeenCalled()
        expect(f.publications.publish).toHaveBeenCalledWith(
            {
                xpertId: f.context.xpertId,
                context: {
                    projectId: f.context.projectId,
                    actor: {
                        tenantId: f.context.tenantId,
                        organizationId: f.context.organizationId,
                        userId: f.context.userId
                    }
                }
            },
            { directory: 'sops/example', requestId }
        )
    })
    it('rejects identity overrides and requires changeSummary at the schema boundary', async () => {
        await expect(
            f.invoke('project_pipeline_publish', { directory: 'sop', requestId: randomUUID(), projectId: randomUUID() })
        ).rejects.toThrow()
        const tool = f.middleware.tools.find((tool) => tool.name === 'project_pipeline_validate')
        await expect(tool.invoke({ directory: 'sop' })).rejects.toThrow()
        expect(f.publications.publish).not.toHaveBeenCalled()
    })
    it('returns the authorized current Project type separately from available templates', async () => {
        const project = {
            projectId: f.context.projectId,
            applicationKey: 'example:application',
            projectTypeKey: 'coding'
        }
        f.workarea.authorize.mockResolvedValue(project)
        expect(await f.invoke('project_pipeline_catalog', {})).toMatchObject({ project, items: [] })
        expect(await f.invoke('project_pipeline_capabilities', {})).toMatchObject({ project })
        f.workarea.authorize.mockRejectedValueOnce(new ForbiddenException())
        expect(await f.invoke('project_pipeline_catalog', {})).not.toHaveProperty('project')
    })
    it('keeps recoverable failures in the tool loop and permits a corrected retry', async () => {
        f.publications.publish
            .mockRejectedValueOnce(
                new ConflictException({
                    code: 'PUBLICATION_DIGEST_CHANGED',
                    issues: [{ code: 'changed', path: ['app/sop.json'] }]
                })
            )
            .mockResolvedValueOnce({ status: 'published' })
        const input = { directory: 'sop', requestId: randomUUID() }
        expect(await f.invoke('project_pipeline_publish', input)).toMatchObject({
            success: false,
            outcome: 'not_confirmed',
            code: 'PUBLICATION_DIGEST_CHANGED'
        })
        expect(await f.invoke('project_pipeline_publish', input)).toMatchObject({ status: 'published' })
    })
    it('reauthorizes every call, hides internal errors and preserves interruption semantics', async () => {
        f.workarea.authorize.mockRejectedValueOnce(new ForbiddenException('sensitive absolute path'))
        expect(await f.invoke('project_pipeline_catalog', {})).toMatchObject({ code: 'HTTP_403' })
        expect(f.catalog.list).not.toHaveBeenCalled()
        f.publications.validate.mockRejectedValueOnce(new Error('/private/tenant/file'))
        expect(JSON.stringify(await f.invoke('project_pipeline_validate', { directory: 'sop' }))).not.toContain(
            '/private/'
        )
        const interrupt = new GraphInterrupt([])
        f.publications.publish.mockRejectedValueOnce(interrupt)
        await expect(f.invoke('project_pipeline_publish', { directory: 'sop', requestId: randomUUID() })).rejects.toBe(
            interrupt
        )
        const stopped = new TaskControlRejected('terminated')
        f.publications.publish.mockRejectedValueOnce(stopped)
        await expect(f.invoke('project_pipeline_publish', { directory: 'sop', requestId: randomUUID() })).rejects.toBe(
            stopped
        )
    })
    it('preserves definitive configuration diagnostics and public authorization explanations', async () => {
        f.catalog.configure.mockRejectedValueOnce(
            new BadRequestException({
                code: 'PIPELINE_TEMPLATE_REF_MISMATCH',
                outcome: 'not_applied',
                message: 'Select the declared template version.',
                issues: [{ code: 'PIPELINE_TEMPLATE_REF_MISMATCH', path: ['templateRef'], ref: 'example@1' }]
            })
        )
        expect(
            await f.invoke('project_pipeline_configure', {
                requestId: randomUUID(),
                contributionKey: 'example',
                templateRef: 'example@hash',
                assistants: {},
                parameters: {}
            })
        ).toMatchObject({
            outcome: 'not_applied',
            code: 'PIPELINE_TEMPLATE_REF_MISMATCH',
            message: 'Select the declared template version.',
            issues: [{ path: ['templateRef'], ref: 'example@1' }]
        })
        f.workarea.authorize.mockRejectedValueOnce(new ForbiddenException('Project manager required.'))
        expect(await f.invoke('project_pipeline_publish', { directory: 'sop', requestId: randomUUID() })).toMatchObject(
            {
                outcome: 'not_applied',
                code: 'HTTP_403',
                message: 'Project manager required.'
            }
        )
        expect(f.publications.publish).not.toHaveBeenCalled()
    })
    it('passes exact published references to binding and leaves starting to Project Tasks', async () => {
        const reference = {
            kind: 'pipeline_template',
            bindingId: randomUUID(),
            version: 'fixed',
            digest: 'a'.repeat(64),
            contentDigest: 'b'.repeat(64),
            key: 'delivery'
        }
        const input = {
            requestId: randomUUID(),
            contributionKey: `agent-pipeline:${reference.bindingId}:delivery`,
            templateRef: 'example.delivery@1',
            assistants: {},
            parameters: {}
        }
        await f.invoke('project_pipeline_configure', { ...input, reference })
        expect(f.catalog.configure).toHaveBeenCalledWith(
            expect.objectContaining({ projectId: f.context.projectId }),
            input,
            false,
            reference
        )
        expect(f.strategy.getToolNames()).not.toContain('project_start_pipeline')
    })
})

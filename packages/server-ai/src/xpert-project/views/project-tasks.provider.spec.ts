import { PipelineTaskFilesService } from './task-data/pipeline-task-files.service'
import { ProjectPipelineSetupService } from '../pipeline/setup/project-setup.service'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ForbiddenException } from '@nestjs/common'
import { withProjectViewRead } from '../services/project-view-read-access'
import { timeline } from './project-views'
import { CommandBus } from '@nestjs/cqrs'
import { randomUUID } from 'node:crypto'
import { ConfigureProjectPipelineParticipantCommand, ResolveProjectTaskExecutionCommand } from '../commands/index'
import { ProjectPipelineOperationActionsService } from '../pipeline/operation-actions/operation-actions.service'
import { ProjectPipelineWorkspaceService } from '../pipeline/queries/pipeline-workspace.service'
import { Test } from '@nestjs/testing'
import type { XpertResolvedViewHostContext } from '@xpert-ai/contracts'
import { ProjectTasksViewProvider } from './project-tasks.provider'
import { ProjectTaskGraphService } from '../services/project-task-graph.service'
import { ProjectTaskRuntimeReadService } from '../runtime/project-task-runtime-read.service'
import { ProjectTaskDecisionService } from '../runtime/project-task-decision.service'
import { ProjectPipelineQueryService } from '../pipeline/queries/pipeline-query.service'
import { ProjectPipelineCommandsService } from '../pipeline/runtime/pipeline-commands.service'
import { ProjectPipelineEvidenceAccessService } from '../pipeline/runtime/pipeline-evidence-access.service'
import { ProjectPipelineCatalogService } from '../pipeline/configuration/pipeline-catalog.service'
import { ProjectPipelineProviderActionsService } from '../pipeline/provider-actions/provider-actions.service'
import { ProjectPipelineSopHandoffStore } from '../pipeline/sop-handoff/sop-handoff.store'
import { ProjectPipelineSopHandoffDispatchAdapter } from '../pipeline/sop-handoff/sop-handoff.adapters'
import { sopHandoffEnvelopeSchema } from '@xpert-ai/contracts'

const project: XpertResolvedViewHostContext = {
    slots: [],
    hostType: 'project',
    hostId: 'p',
    tenantId: 't',
    organizationId: 'o',
    userId: 'u'
}
const agent: XpertResolvedViewHostContext = {
    ...project,
    hostType: 'agent',
    hostId: 'assistant',
    runtimeScope: {
        projectId: 'p',
        conversationId: 'c',
        dataScopeKey: 'scope',
        workspaceFiles: { catalog: 'projects', scopeId: 'p', projectId: 'p' }
    }
}
const handoffEnvelope = sopHandoffEnvelopeSchema.parse({
    schemaVersion: 1,
    handoffId: '99999999-9999-4999-8999-999999999999',
    correlationId: '88888888-8888-4888-8888-888888888888',
    idempotencyKey: '77777777-7777-4777-8777-777777777777',
    scope: { tenantId: 't', organizationId: 'o', projectId: 'p' },
    templateRef: 'erp.approval@1',
    stepKey: 'approve',
    source: {
        appKey: 'procurement',
        roleKey: 'buyer',
        reference: { type: 'quote_comparison', id: 'quote-1', revision: 1 },
        revision: 1
    },
    target: { appKey: 'finance', roleKey: 'controller', capabilityRef: 'finance.posting-preview@1' },
    input: { schemaRef: 'erp.posting-input@1', references: [], evidence: [] },
    status: 'requested',
    createdAt: '2026-12-27T00:00:00.000Z',
    updatedAt: '2026-12-27T00:00:00.000Z'
})
async function fixture() {
    const tasks = {
        viewIndex: jest.fn().mockResolvedValue({ tasks: [], executions: [] }),
        graph: jest.fn().mockResolvedValue({ tasks: [] })
    }
    const commands = {
        execute: jest.fn().mockResolvedValue({
            projectId: 'p',
            conversationId: 'c',
            threadId: 'thread',
            agentExecutionId: 'execution',
            xpertId: 'assistant'
        })
    }
    const projectTypes = {
        entry: jest.fn().mockResolvedValue({
            kind: 'assistant',
            xpertId: 'assistant',
            viewKey: 'registered__review',
            selectionId: 'review',
            parameters: { tab: 'draft' }
        })
    }
    const pipelines = { list: jest.fn(), graph: jest.fn(), rounds: jest.fn() }
    const analytics = { read: jest.fn() }
    const handoffs = { readForNode: jest.fn().mockResolvedValue(null) }
    const handoffDispatch = { accept: jest.fn(), execute: jest.fn() }
    const catalog = {
        list: jest.fn().mockResolvedValue({ canManage: false, items: [], assistants: [] }),
        configure: jest.fn().mockResolvedValue({ id: 'configured' })
    }
    const module = await Test.createTestingModule({
        providers: [
            ProjectTasksViewProvider,
            { provide: ProjectPipelineSetupService, useValue: {} },
            { provide: PipelineTaskFilesService, useValue: { list: jest.fn(), download: jest.fn() } },
            { provide: CommandBus, useValue: commands },
            { provide: ProjectPipelineOperationActionsService, useValue: { list: jest.fn(), submit: jest.fn() } },
            { provide: ProjectPipelineWorkspaceService, useValue: projectTypes },
            { provide: ProjectTaskGraphService, useValue: tasks },
            { provide: ProjectTaskRuntimeReadService, useValue: {} },
            { provide: ProjectTaskDecisionService, useValue: {} },
            { provide: ProjectPipelineQueryService, useValue: pipelines },
            { provide: ProjectPipelineCommandsService, useValue: {} },
            { provide: ProjectPipelineEvidenceAccessService, useValue: {} },
            {
                provide: ProjectPipelineCatalogService,
                useValue: catalog
            },
            { provide: ProjectPipelineProviderActionsService, useValue: { list: jest.fn(), submit: jest.fn() } },
            { provide: ProjectPipelineAnalyticsService, useValue: analytics },
            { provide: ProjectPipelineSopHandoffStore, useValue: handoffs },
            { provide: ProjectPipelineSopHandoffDispatchAdapter, useValue: handoffDispatch }
        ]
    }).compile()
    return {
        provider: module.get(ProjectTasksViewProvider),
        tasks,
        commands,
        pipelines,
        analytics,
        handoffs,
        handoffDispatch,
        projectTypes,
        catalog
    }
}
describe('shared project task View', () => {
    afterEach(() => jest.restoreAllMocks())
    it('allows only download through the task view file bridge', async () => {
        const { provider } = await fixture()
        expect(provider.getViewManifests(project, timeline.slot)[0].fileAccess).toEqual({ purposes: ['download'] })
        await expect(
            provider.resolveViewFile(project, 'other', { purpose: 'download', fileKey: 'pipeline-output' })
        ).rejects.toThrow()
    })
    it('runs scoped reads through the same provider without legacy graphs or execution results', async () => {
        const { provider, tasks, pipelines } = await fixture()
        const { hostId: projectId, tenantId, userId, organizationId } = project
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue({
            principalType: 'client_secret' as const,
            id: userId,
            tenantId,
            requestedOrganizationId: organizationId,
            resourceScope: { kind: 'project', projectId }
        })
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(userId)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(organizationId)
        const id = '00000000-0000-4000-8000-000000000001'
        await withProjectViewRead(
            {
                projectId,
                tenantId,
                userId,
                organizationId,
                ownerId: 'owner',
                viewKey: timeline.viewKey,
                readActions: []
            },
            async () => {
                await expect(provider.getViewData(project, 'timeline')).resolves.toMatchObject({ item: { tasks: [] } })
                for (const parameters of [
                    { readAction: 'pipeline-list' },
                    { compactAvatars: true },
                    {
                        contractVersion: 2,
                        resource: 'execution-result',
                        taskId: id,
                        executionId: id,
                        expectedRevision: 1
                    }
                ]) {
                    await expect(provider.getViewData(project, 'timeline', { parameters })).rejects.toThrow(
                        ForbiddenException
                    )
                }
                pipelines.graph.mockResolvedValue({ tasks: { tasks: [], executions: [] } })
                await provider.executeViewAction(project, 'timeline', 'pipeline-graph', { input: { instanceId: id } })
                expect(pipelines.graph).toHaveBeenCalledWith(
                    expect.anything(),
                    id,
                    expect.objectContaining({ compact: true })
                )
            }
        )
        expect(tasks.viewIndex).toHaveBeenCalledTimes(1)
        expect(tasks.graph).not.toHaveBeenCalled()
        await expect(provider.getViewData(project)).rejects.toThrow(ForbiddenException)
    })
    it('loads historical templates on demand within the current Project and negotiated protocol', async () => {
        const { provider, catalog } = await fixture()
        const context = { projectId: 'p', actor: { tenantId: 't', organizationId: 'o', userId: 'u' } }
        await provider.executeViewAction(agent, 'timeline', 'pipeline-catalog', { input: { protocol: 3 } })
        expect(catalog.list).toHaveBeenLastCalledWith(context, { protocol: 3 }, false)
        await provider.executeViewAction(agent, 'timeline', 'pipeline-template-versions', { input: { protocol: 3 } })
        expect(catalog.list).toHaveBeenLastCalledWith(context, { protocol: 3 }, true)
        await expect(
            provider.executeViewAction(agent, 'timeline', 'pipeline-template-versions', {
                input: { protocol: 3, projectId: 'foreign' }
            })
        ).rejects.toThrow()
        expect(catalog.list).toHaveBeenCalledTimes(2)
    })
    it('passes an exact file reference separately from configuration and keeps native configuration supported', async () => {
        const { provider, catalog } = await fixture()
        const context = { projectId: 'p', actor: { tenantId: 't', organizationId: 'o', userId: 'u' } }
        const configuration = {
            requestId: randomUUID(),
            contributionKey: 'coding',
            templateRef: 'coding@1',
            appointmentIds: {},
            parameters: {}
        }
        const reference = {
            kind: 'pipeline_template',
            bindingId: randomUUID(),
            version: '1',
            digest: 'a'.repeat(64),
            contentDigest: 'b'.repeat(64),
            key: 'coding'
        }
        await provider.executeViewAction(agent, 'timeline', 'pipeline-configure', {
            input: { ...configuration, reference }
        })
        expect(catalog.configure).toHaveBeenLastCalledWith(context, configuration, false, reference)
        await provider.executeViewAction(agent, 'timeline', 'pipeline-configure', { input: configuration })
        expect(catalog.configure).toHaveBeenLastCalledWith(context, configuration, false, undefined)
        await expect(
            provider.executeViewAction(agent, 'timeline', 'pipeline-configure', {
                input: { ...configuration, reference: { ...reference, contentDigest: 'bad' } }
            })
        ).rejects.toThrow()
        expect(catalog.configure).toHaveBeenCalledTimes(2)
    })
    it('resolves the business Workbench view from the current Project and retains exact node focus', async () => {
        const { provider, projectTypes } = await fixture()
        const pipelineNodeId = '99999999-9999-4999-8999-999999999999'
        const result = await provider.executeViewAction(agent, 'timeline', 'workspace-target', {
            input: { pipelineNodeId }
        })
        expect(projectTypes.entry).toHaveBeenCalledWith(
            { projectId: 'p', actor: { tenantId: 't', organizationId: 'o', userId: 'u' } },
            { xpertId: 'assistant', pipelineNodeId },
            'navigation'
        )
        expect(result.data).toEqual({
            target: 'workbench.view',
            projectId: 'p',
            xpertId: 'assistant',
            viewKey: 'registered__review',
            selectionId: 'review',
            parameters: { tab: 'draft' }
        })
        expect(
            (await provider.executeViewAction(project, 'timeline', 'workspace-target', { input: {} })).data
        ).toMatchObject({ target: 'assistant.project', viewKey: 'registered__review' })
        for (const field of ['projectId', 'xpertId', 'viewKey', 'url']) {
            await expect(
                provider.executeViewAction(agent, 'timeline', 'workspace-target', { input: { [field]: 'forged' } })
            ).rejects.toThrow()
        }
        projectTypes.entry.mockResolvedValue({ kind: 'assistant', xpertId: 'other', viewKey: 'other' })
        await expect(provider.executeViewAction(agent, 'timeline', 'workspace-target', { input: {} })).rejects.toThrow()
        projectTypes.entry.mockRejectedValue(Error('revoked'))
        await expect(provider.executeViewAction(agent, 'timeline', 'workspace-target', { input: {} })).rejects.toThrow(
            'revoked'
        )
    })
    it('opens a project-owned application when its registered entry is not Assistant-scoped', async () => {
        const { provider, projectTypes } = await fixture()
        projectTypes.entry.mockResolvedValue({
            kind: 'project',
            projectId: 'p',
            projectType: { applicationKey: 'finance', projectTypeKey: 'general-ledger' }
        })

        await expect(
            provider.executeViewAction(project, 'timeline', 'workspace-target', { input: {} })
        ).resolves.toEqual({
            success: true,
            data: { target: 'project.application', projectId: 'p' }
        })
    })
    it('advertises an on-demand Agent view behind its feature and current project', async () => {
        const { provider } = await fixture()
        expect(provider.getViewManifests(agent, 'agent.workbench')[0]).toMatchObject({
            icon: { type: 'svg', value: expect.stringContaining('<svg') },
            workbench: { openMode: 'on-demand' },
            activation: { requiredFeatures: ['project.tasks'] }
        })
        expect(provider.getViewManifests({ ...agent, runtimeScope: undefined }, 'agent.workbench')).toEqual([])
        expect(provider.getViewManifests(project, 'task.management')[0].workbench).toBeUndefined()
    })
    it('publishes localized setup actions only on the project management View', async () => {
        const { provider } = await fixture()
        const actions = provider.getViewManifests(project, 'task.management')[0].actions
        expect(actions.find((action) => action.key === 'pipeline-setup-apply')).toMatchObject({
            requiredHostAccess: 'manage',
            label: { en_US: 'Add project assistants', zh_Hans: '补齐项目助手', zh_Hant: '補齊專案助理' }
        })
        expect(
            provider
                .getViewManifests(agent, 'agent.workbench')[0]
                .actions.some((action) => action.key.startsWith('pipeline-setup-'))
        ).toBe(false)
    })
    it('exposes a scoped Handoff read for the node details card', async () => {
        const { provider, handoffs } = await fixture()
        const input = {
            instanceId: '99999999-9999-4999-8999-999999999999',
            roundId: '88888888-8888-4888-8888-888888888888',
            nodeInstanceId: '77777777-7777-4777-8777-777777777777'
        }
        await expect(provider.executeViewAction(project, 'timeline', 'pipeline-handoff', { input })).resolves.toEqual({
            success: true,
            data: null
        })
        expect(handoffs.readForNode).toHaveBeenCalledWith(
            { projectId: 'p', actor: { tenantId: 't', organizationId: 'o', userId: 'u' } },
            input
        )
    })
    it('routes interactive Handoff accept and execute actions through the explicit adapter stages', async () => {
        const { provider, pipelines, handoffs, handoffDispatch } = await fixture()
        const input = {
            instanceId: '99999999-9999-4999-8999-999999999999',
            roundId: '88888888-8888-4888-8888-888888888888',
            nodeInstanceId: '77777777-7777-4777-8777-777777777777'
        }
        pipelines.graph.mockResolvedValue({
            instance: { id: input.instanceId },
            roundId: input.roundId,
            runId: '66666666-6666-4666-8666-666666666666',
            round: { generation: 1, inputDigest: 'a'.repeat(64) },
            nodes: [{ id: input.nodeInstanceId }]
        })
        handoffs.readForNode.mockResolvedValue({ envelope: handoffEnvelope, receipt: null, events: [] })
        const accepted = {
            schemaVersion: 1,
            handoffId: handoffEnvelope.handoffId,
            receiptId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            attempt: 1,
            occurredAt: '2026-12-27T00:01:00.000Z',
            status: 'accepted' as const
        }
        const completed = {
            schemaVersion: 1,
            handoffId: handoffEnvelope.handoffId,
            receiptId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            attempt: 1,
            occurredAt: '2026-12-27T00:02:00.000Z',
            status: 'completed' as const,
            outputs: [],
            evidence: [],
            digest: 'receipt-digest'
        }
        handoffDispatch.accept.mockResolvedValue(accepted)
        handoffDispatch.execute.mockResolvedValue(completed)

        await provider.executeViewAction(project, 'timeline', 'pipeline-handoff-accept', { input })
        expect(handoffDispatch.accept).toHaveBeenCalledWith(
            expect.objectContaining({ idempotencyKey: handoffEnvelope.idempotencyKey }),
            handoffEnvelope
        )
        await provider.executeViewAction(project, 'timeline', 'pipeline-handoff-execute', { input })
        expect(handoffDispatch.execute).toHaveBeenCalledWith(
            expect.objectContaining({ work: expect.objectContaining({ nodeInstanceId: input.nodeInstanceId }) }),
            handoffEnvelope
        )
    })
    it('declares the same read, edit and management requirements for both project hosts', async () => {
        const { provider } = await fixture()
        for (const context of [agent, project]) {
            const slot = context.hostType === 'agent' ? 'agent.workbench' : 'task.management'
            const [manifest] = provider.getViewManifests(context, slot)
            const required = new Map(manifest.actions.map((action) => [action.key, action.requiredHostAccess]))
            expect(required.get('pipeline-graph')).toBe('read')
            expect(required.get('change')).toBe('edit')
            expect(required.get('pipeline-next-round')).toBe('edit')
            expect(required.get('pipeline-operation-action')).toBe('manage')
            expect(required.get('pipeline-handoff-accept')).toBe('edit')
            expect(required.get('pipeline-handoff-execute')).toBe('edit')
            expect(required.has('pipeline-handoff-create-test')).toBe(false)
        }
    })
    it('uses the runtime project rather than the Assistant id or UI-supplied identifiers', async () => {
        const { provider, tasks, commands } = await fixture()
        await provider.getViewData(agent)
        expect(tasks.graph).toHaveBeenCalledWith({
            projectId: 'p',
            actor: { tenantId: 't', organizationId: 'o', userId: 'u' }
        })
    })
    it('resolves the exact execution through the authorized command before navigation', async () => {
        const { provider, tasks, commands } = await fixture()
        const taskExecutionId = '99999999-9999-4999-8999-999999999999'
        const result = await provider.executeViewAction(agent, 'timeline', 'execution-target', {
            input: { taskExecutionId }
        })
        expect(commands.execute).toHaveBeenCalledWith(
            new ResolveProjectTaskExecutionCommand(
                { projectId: 'p', actor: { tenantId: 't', organizationId: 'o', userId: 'u' } },
                { kind: 'task_execution', taskExecutionId }
            )
        )
        expect(result.data).toMatchObject({ target: 'assistant.execution', executionId: 'execution' })
        const conversation = await provider.executeViewAction(agent, 'timeline', 'execution-target', {
            input: { taskExecutionId, destination: 'conversation' }
        })
        expect(conversation.data).toMatchObject({
            target: 'assistant.conversation',
            conversationId: 'c',
            threadId: 'thread'
        })
        commands.execute.mockRejectedValue(Error('access_denied'))
        await expect(
            provider.executeViewAction(agent, 'timeline', 'execution-target', { input: { taskExecutionId } })
        ).rejects.toThrow('access_denied')
    })
    it('opens Pipeline Runtime results in their Project without fabricating chat navigation', async () => {
        const { provider, tasks, commands } = await fixture()
        const taskExecutionId = '99999999-9999-4999-8999-999999999999'
        commands.execute.mockResolvedValue({
            kind: 'runtime_invocation',
            projectId: 'p',
            invocationId: 'invocation'
        })
        const result = await provider.executeViewAction(project, 'timeline', 'execution-target', {
            input: { taskExecutionId }
        })
        expect(result.data).toEqual({
            target: 'assistant.project',
            projectId: 'p',
            selectionId: 'invocation',
            viewKey: 'platform.agent-results__results'
        })
        await expect(
            provider.executeViewAction(project, 'timeline', 'execution-target', {
                input: { taskExecutionId, destination: 'conversation' }
            })
        ).rejects.toThrow()
    })
    it('opens a view in the existing Agent Workbench without navigating its chat, with a generic fallback', async () => {
        const { provider, tasks, commands } = await fixture()
        const taskExecutionId = '99999999-9999-4999-8999-999999999999'
        for (const coding of [true, false]) {
            commands.execute.mockResolvedValue({
                projectId: 'p',
                invocationId: 'invocation',
                ...(coding ? { codingInvocationId: 'invocation' } : {})
            })
            const result = await provider.executeViewAction(agent, 'timeline', 'execution-target', {
                input: { taskExecutionId }
            })
            expect(result.data).toMatchObject({
                target: 'workbench.view',
                projectId: 'p',
                selectionId: 'invocation',
                viewKey: coding ? 'platform.coding-execution__execution' : 'platform.agent-results__results'
            })
            const projectResult = await provider.executeViewAction(project, 'timeline', 'execution-target', {
                input: { taskExecutionId }
            })
            expect(projectResult.data).toMatchObject({
                target: 'assistant.project',
                projectId: 'p',
                selectionId: 'invocation'
            })
        }
    })
})
import { ProjectPipelineAnalyticsService } from '../pipeline/queries/pipeline-analytics.service'

it('pins Pipeline graph and analytics reads to the resolved host scope and rejects overrides', async () => {
    const { provider, pipelines, analytics } = await fixture()
    const input = {
        instanceId: '99999999-9999-4999-8999-999999999999',
        roundId: '88888888-8888-4888-8888-888888888888'
    }
    const window = { from: '2026-10-18T00:00:00Z', to: '2026-10-19T00:00:00Z' }
    for (const host of [project, agent]) {
        await provider.executeViewAction(host, 'timeline', 'pipeline-graph', { input })
        expect(pipelines.graph).toHaveBeenLastCalledWith(
            { projectId: 'p', actor: { tenantId: 't', organizationId: 'o', userId: 'u' } },
            input.instanceId,
            { roundId: input.roundId }
        )
        await provider.executeViewAction(host, 'timeline', 'pipeline-analytics', { input: window })
        expect(analytics.read).toHaveBeenLastCalledWith(
            { projectId: 'p', actor: { tenantId: 't', organizationId: 'o', userId: 'u' } },
            window
        )
    }
    pipelines.graph.mockClear()
    analytics.read.mockClear()
    for (const field of ['projectId', 'tenantId', 'organizationId', 'actor']) {
        await expect(
            provider.executeViewAction(agent, 'timeline', 'pipeline-graph', {
                input: { ...input, [field]: 'forged' }
            })
        ).rejects.toThrow()
        await expect(
            provider.executeViewAction(agent, 'timeline', 'pipeline-analytics', {
                input: { ...window, [field]: 'forged' }
            })
        ).rejects.toThrow()
    }
    await expect(
        provider.executeViewAction({ ...agent, runtimeScope: undefined }, 'timeline', 'pipeline-graph', { input })
    ).rejects.toThrow()
    expect(pipelines.graph).not.toHaveBeenCalled()
    expect(analytics.read).not.toHaveBeenCalled()
})

it('configures responsibilities through the same scoped command from Project and Assistant hosts', async () => {
    const { provider, commands } = await fixture()
    const input = {
        instanceId: '99999999-9999-4999-8999-999999999999',
        roundId: '88888888-8888-4888-8888-888888888888',
        requestId: '77777777-7777-4777-8777-777777777777',
        key: 'review',
        expectedRevision: '2',
        mode: 'inherit' as const,
        userIds: [],
        reason: 'Restore eligible reviewers'
    }
    commands.execute.mockResolvedValue({ accepted: true })
    for (const host of [project, agent]) {
        const result = await provider.executeViewAction(host, 'timeline', 'pipeline-participant-configure', { input })
        expect(result).toEqual({ success: true, data: { accepted: true } })
        expect(commands.execute).toHaveBeenLastCalledWith(
            new ConfigureProjectPipelineParticipantCommand(
                { projectId: 'p', actor: { tenantId: 't', organizationId: 'o', userId: 'u' } },
                input
            )
        )
    }
    commands.execute.mockClear()
    for (const field of ['projectId', 'tenantId', 'organizationId', 'actor', 'scope']) {
        await expect(
            provider.executeViewAction(agent, 'timeline', 'pipeline-participant-configure', {
                input: { ...input, [field]: 'forged' }
            })
        ).rejects.toThrow()
    }
    await expect(
        provider.executeViewAction(
            { ...agent, runtimeScope: undefined },
            'timeline',
            'pipeline-participant-configure',
            { input }
        )
    ).rejects.toThrow()
    expect(commands.execute).not.toHaveBeenCalled()
    commands.execute.mockRejectedValue(new Error('read-only'))
    await expect(
        provider.executeViewAction(agent, 'timeline', 'pipeline-participant-configure', { input })
    ).rejects.toThrow('read-only')
})

jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
jest.mock('../entities/project-task.entity', () => ({ XpertProjectTask: class {} }))
jest.mock('../entities/project-task-execution.entity', () => ({ XpertProjectTaskExecution: class {} }))
jest.mock('../../agent-invocation/invocation.entity', () => ({ AgentInvocationEntity: class {} }))
jest.mock('../../artifacts/entities/artifact.entity', () => ({ Artifact: class {} }))
jest.mock('../services/project-access.service', () => ({ XpertProjectAccessService: class {} }))
jest.mock('i18next', () => ({ t: (key: string) => key }))
import { codingExecutionViewKey, type ProjectTaskExecutionPurpose } from '@xpert-ai/contracts'
import { ForbiddenException } from '@nestjs/common'
import { DataSource, In, IsNull } from 'typeorm'
import { randomUUID } from 'node:crypto'
import type { ResourceCardContext, ResourceCardReadRequest, ResourceCardResolution } from '@xpert-ai/plugin-sdk'
import { ProjectTaskCardProvider } from './project-task-card.provider'
import { XpertProjectTask } from '../entities/project-task.entity'
import { XpertProjectTaskExecution } from '../entities/project-task-execution.entity'
import { AgentInvocationEntity } from '../../agent-invocation/invocation.entity'
import { XpertProjectAccessService } from '../services/project-access.service'
import { projectTaskDispatchIntentSchema, projectTaskInvocationScope } from './project-task-dispatch.schema'
import { agentInvocationId } from '../../agent-invocation/invocation-runtime'

function fixture() {
    const task = { id: 'task', status: 'done' }
    const attempt = {
        id: 'attempt',
        taskId: 'task',
        invocationId: 'invocation',
        attempt: 1,
        purpose: { type: 'implementation' }
    }
    const record = {
        id: 'invocation',
        invocation: {
            id: 'invocation',
            scope: { parentExecutionId: 'run' },
            status: 'succeeded',
            result: { text: '' },
            request: {
                target: { provider: 'opencode' },
                dispatch: {
                    projectTask: {
                        purpose: { type: 'implementation' } as ProjectTaskExecutionPurpose,
                        projectId: 'project',
                        projectTaskId: 'task',
                        taskExecutionId: 'attempt'
                    }
                }
            }
        }
    }
    const tasks = { findBy: jest.fn().mockResolvedValue([task]) }
    const attempts = { find: jest.fn().mockResolvedValue([attempt]) }
    const invocations = { findBy: jest.fn().mockResolvedValue([record]) }
    const dataSource = {
        getRepository: (entity: unknown) => {
            if (entity === XpertProjectTask) return tasks
            if (entity === XpertProjectTaskExecution) return attempts
            if (entity === AgentInvocationEntity) return invocations
            throw new Error('Unexpected entity')
        }
    } as unknown as DataSource
    const projects = { assertCanRead: jest.fn() }
    const provider = new ProjectTaskCardProvider(dataSource, projects as unknown as XpertProjectAccessService)
    const requests: ResourceCardReadRequest[] = [
        {
            key: '0',
            messageId: 'message',
            executionId: 'run',
            card: provider.createCard({
                type: 'execution',
                id: 'attempt',
                title: 'Original title',
                status: 'running',
                attempt: 1
            })
        }
    ]
    const context: ResourceCardContext = {
        tenantId: 'tenant',
        organizationId: 'org',
        userId: 'viewer',
        conversationId: 'conversation',
        threadId: 'thread',
        projectId: 'project',
        signal: new AbortController().signal
    }
    return { provider, context, requests, task, attempt, record, tasks, attempts, invocations, projects }
}
function resolved(result: ResourceCardResolution) {
    expect(result.status).toBe('resolved')
    if (result.status !== 'resolved') throw new Error('Expected resolved card')
    return result.card
}

describe('project task ResourceCardProvider', () => {
    it('opens the exact execution even when the runtime has not recorded coding activity', async () => {
        const f = fixture()
        f.record.invocation.request.target.provider = 'codex'
        f.record.invocation.status = 'unknown'
        const [resolution] = await f.provider.resolveMany(f.context, f.requests)
        expect(resolved(resolution).open).toMatchObject({
            viewKey: codingExecutionViewKey,
            selectionId: 'invocation'
        })
    })
    it('binds resumed cards to the admitting execution and canonical persisted invocation', async () => {
        const f = fixture()
        const scope = {
            tenantId: randomUUID(),
            organizationId: randomUUID(),
            userId: randomUUID(),
            workspaceId: randomUUID(),
            projectId: randomUUID(),
            conversationId: randomUUID(),
            parentExecutionId: randomUUID(),
            callerXpertId: randomUUID(),
            callerAgentKey: 'main'
        }
        const taskId = randomUUID(),
            attemptId = randomUUID(),
            requestId = randomUUID(),
            bindingId = randomUUID()
        const intent = projectTaskDispatchIntentSchema.parse({
            version: 1,
            scope,
            invocationParentExecutionId: randomUUID(),
            input: { requestId, taskId, expectedRevision: 1, bindingId, instructions: '' },
            request: {
                callId: `project-task:${requestId}`,
                target: { bindingId, provider: 'test', reference: 'test', revision: '1', configuration: {} },
                input: { prompt: 'task' },
                dispatch: {
                    version: 1,
                    requestId,
                    sourceMessageId: 'source',
                    replyTo: {
                        xpertId: scope.callerXpertId,
                        agentKey: 'main',
                        conversationId: scope.conversationId,
                        threadId: 'thread'
                    },
                    projectTask: {
                        projectId: scope.projectId,
                        projectTaskId: taskId,
                        taskExecutionId: attemptId,
                        purpose: { type: 'implementation' },
                        specification: {
                            digest: `sha256:${'a'.repeat(64)}`,
                            specification: { version: 1, title: 'task', requirements: ['Task works'], steps: [] }
                        }
                    }
                }
            }
        })
        const id = agentInvocationId(projectTaskInvocationScope(intent), intent.request.callId)
        const record = {
            id,
            invocation: { scope: projectTaskInvocationScope(intent), request: intent.request, status: 'succeeded' }
        }
        f.attempts.find.mockResolvedValue([
            {
                id: attemptId,
                taskId,
                invocationId: id,
                attempt: 1,
                purpose: { type: 'implementation' },
                dispatchIntent: intent
            }
        ])
        f.invocations.findBy.mockResolvedValue([record])
        const context = {
            ...f.context,
            tenantId: scope.tenantId,
            organizationId: scope.organizationId,
            userId: scope.userId,
            projectId: scope.projectId,
            conversationId: scope.conversationId
        }
        const request = {
            ...f.requests[0],
            executionId: scope.parentExecutionId,
            card: f.provider.createCard({
                type: 'execution',
                id: attemptId,
                title: 'task',
                status: 'succeeded',
                attempt: 1
            })
        }
        expect((await f.provider.resolveMany(context, [request]))[0].status).toBe('resolved')
        expect(
            (
                await f.provider.resolveMany(context, [{ ...request, executionId: intent.invocationParentExecutionId }])
            )[0]
        ).toMatchObject({ status: 'unavailable', reason: 'forbidden' })
        expect((await f.provider.resolveMany({ ...context, userId: randomUUID() }, [request]))[0].status).toBe(
            'unavailable'
        )
        record.invocation.request = { ...intent.request, input: { prompt: 'another task' } }
        expect((await f.provider.resolveMany(context, [request]))[0].status).toBe('unavailable')
    })
    it('only displays review verdicts bound to the pinned implementation and evidence', async () => {
        const f = fixture()
        const purpose: ProjectTaskExecutionPurpose = {
            type: 'review',
            implementationExecutionId: randomUUID(),
            implementationInvocationId: randomUUID(),
            specificationDigest: `sha256:${'a'.repeat(64)}`,
            evidence: [{ type: 'invocation_result', invocationId: randomUUID(), revision: 1 }]
        }
        f.attempts.find.mockResolvedValue([{ ...f.attempt, attempt: 2, purpose }])
        f.record.invocation.request.dispatch.projectTask.purpose = purpose
        f.record.invocation.result.text = '# Review\nIncorrect total. Evidence-only review.'
        let results = await f.provider.resolveMany(f.context, f.requests)
        expect(resolved(results[0]).description).toContain('ReportDelivered')
        f.record.invocation.request.dispatch.projectTask.purpose = { type: 'implementation' }
        results = await f.provider.resolveMany(f.context, f.requests)
        expect(resolved(results[0]).description).toContain('ReportUnavailable')
    })

    it('batches reads while enforcing owner, conversation and project scope', async () => {
        const f = fixture()
        const requests = [...f.requests, { ...f.requests[0], key: '1', messageId: 'second-message' }]
        const results = await f.provider.resolveMany(f.context, requests)
        expect(f.projects.assertCanRead).toHaveBeenCalledWith('project')
        expect(f.attempts.find).toHaveBeenCalledTimes(1)
        expect(f.attempts.find).toHaveBeenCalledWith({
            select: expect.objectContaining({ dispatchIntent: true }),
            where: {
                id: In(['attempt']),
                tenantId: 'tenant',
                organizationId: 'org',
                projectId: 'project',
                conversationId: 'conversation',
                threadId: 'thread'
            }
        })
        expect(f.invocations.findBy).toHaveBeenCalledTimes(1)
        expect(f.invocations.findBy).toHaveBeenCalledWith({
            id: In(['invocation']),
            tenantId: 'tenant',
            organizationId: 'org',
            ownerId: 'viewer'
        })
        expect(results.map((result) => result.key)).toEqual(['0', '1'])
        expect(resolved(results[0]).title).toBe('Original title')
        expect(resolved(results[0]).description).toContain('succeeded')
        expect(resolved(results[0]).description).not.toContain('done')
    })

    it('does not expose another owner’s invocation or a missing/foreign attempt', async () => {
        const f = fixture()
        f.invocations.findBy.mockResolvedValue([])
        expect(await f.provider.resolveMany(f.context, f.requests)).toEqual([
            { key: '0', status: 'unavailable', reason: 'forbidden' }
        ])
        f.attempts.find.mockResolvedValue([])
        expect(await f.provider.resolveMany(f.context, f.requests)).toEqual([
            { key: '0', status: 'unavailable', reason: 'not_found' }
        ])
    })

    it('returns explicit unavailability without reading resources after project permission is revoked', async () => {
        const f = fixture()
        f.projects.assertCanRead.mockRejectedValue(new ForbiddenException())
        expect(await f.provider.resolveMany(f.context, f.requests)).toEqual([
            { key: '0', status: 'unavailable', reason: 'forbidden' }
        ])
        expect(f.attempts.find).not.toHaveBeenCalled()
        expect(f.tasks.findBy).not.toHaveBeenCalled()
        expect(f.invocations.findBy).not.toHaveBeenCalled()
    })

    it.each(['parentExecutionId', 'projectId', 'projectTaskId', 'taskExecutionId'] as const)(
        'rejects an invocation with a foreign %s',
        async (field) => {
            const f = fixture()
            if (field === 'parentExecutionId') f.record.invocation.scope.parentExecutionId = 'foreign'
            else f.record.invocation.request.dispatch.projectTask[field] = 'foreign'
            expect(await f.provider.resolveMany(f.context, f.requests)).toEqual([
                { key: '0', status: 'unavailable', reason: 'forbidden' }
            ])
        }
    )

    it('refreshes legacy task cards without rewriting the original title', async () => {
        const f = fixture()
        const requests = [
            {
                ...f.requests[0],
                card: f.provider.createCard({ type: 'task', id: 'task', title: 'Old title', status: 'todo' })
            }
        ]
        const results = await f.provider.resolveMany(f.context, requests)
        expect(resolved(results[0])).toMatchObject({ title: 'Old title' })
        expect(resolved(results[0]).description).toContain('done')
        expect(requests[0].card.description).toContain('todo')
        expect(f.invocations.findBy).not.toHaveBeenCalled()
    })

    it('does not require a project for generic dispatch and reports missing project resources explicitly', async () => {
        const f = fixture()
        expect(await f.provider.resolveMany({ ...f.context, projectId: null }, f.requests)).toEqual([
            { key: '0', status: 'unavailable', reason: 'not_found' }
        ])
        expect(f.projects.assertCanRead).not.toHaveBeenCalled()
    })

    it('keeps null organization scope explicit', async () => {
        const f = fixture()
        await f.provider.resolveMany({ ...f.context, organizationId: null }, f.requests)
        expect(f.attempts.find).toHaveBeenCalledWith(
            expect.objectContaining({ where: expect.objectContaining({ organizationId: IsNull() }) })
        )
        expect(f.invocations.findBy).toHaveBeenCalledWith(expect.objectContaining({ organizationId: IsNull() }))
    })
})

describe('project task ResourceCardProvider presentation', () => {
    it.each([true, false])('shows the %s review verdict separately from execution success', (reviewReportAvailable) => {
        const card = fixture().provider.createCard({
            type: 'execution',
            id: 'review',
            title: 'Task',
            attempt: 2,
            purpose: 'review',
            provider: 'opencode',
            status: 'succeeded',
            reviewReportAvailable
        })
        expect(card.description).toContain(reviewReportAvailable ? 'ReportDelivered' : 'ReportUnavailable')
        expect(card.description).not.toContain('Status.succeeded')
        expect(card.description).toContain('OpenCode')
    })
    it('does not imply approval when the successful review has no validated verdict', () => {
        const card = fixture().provider.createCard({
            type: 'execution',
            id: 'review',
            title: 'Task',
            attempt: 2,
            purpose: 'review',
            status: 'succeeded'
        })
        expect(card.description).toContain('ReportUnavailable')
    })
    it('keeps an execution failure distinct from a review verdict', () => {
        const card = fixture().provider.createCard({
            type: 'execution',
            id: 'review',
            title: 'Task',
            attempt: 2,
            purpose: 'review',
            status: 'failed',
            reviewReportAvailable: true
        })
        expect(card.description).toContain('Status.failed')
        expect(card.description).not.toContain('ReportDelivered')
    })
    it('uses a readable executor name while preserving the resource identity and task entry point', () => {
        const card = fixture().provider.createCard({
            type: 'execution',
            id: 'implementation',
            title: 'Task',
            attempt: 1,
            provider: 'codex-computer',
            status: 'running'
        })
        expect(card.description).toContain('Codex')
        expect(card.icon).toMatchObject({ type: 'svg', alt: 'Codex' })
        expect(card.description).not.toContain('Attempt')
        expect(card.resource).toEqual({ namespace: 'platform.project-tasks', type: 'execution', id: 'implementation' })
        expect(card.open.viewKey).toBe('platform.project-tasks__timeline')
    })
})

import { ProjectTaskReportFilesService } from './project-task-report-files.service'
import { ProjectReviewEnvironment } from '../review/project-review.environment'
jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { Test } from '@nestjs/testing'
import { DataSource } from 'typeorm'
import { getRepositoryToken } from '@nestjs/typeorm'
import { randomUUID } from 'node:crypto'
import i18next from 'i18next'
import { codingExecutionViewKey, ProjectTaskDispatchInput } from '@xpert-ai/contracts'
import { AgentInvocation, AgentInvocationRequest, AgentInvocationScope, AgentTarget } from '@xpert-ai/plugin-sdk'
import { XpertProjectTaskExecution } from '../entities/project-task-execution.entity'
import { XpertProjectTask } from '../entities/project-task.entity'
import { XpertProject } from '../entities/project.entity'
import { AgentInvocationEntity } from '../../agent-invocation/invocation.entity'
import { AgentInvocationFactoryService } from '../../agent-invocation/invocation-factory.service'
import { agentInvocationId } from '../../agent-invocation/invocation-runtime'
import { ProjectTaskRuntimeContextService } from './project-task-runtime-context.service'
import { ProjectTaskDispatchService } from './project-task-dispatch.service'
import { ProjectTaskCaller } from './project-task-dispatch.schema'
import { ProjectTaskCardProvider } from './project-task-card.provider'
import { XpertProjectAccessService } from '../services/project-access.service'
import { XpertProjectXpertBindingService } from '../services/project-xpert-binding.service'

async function fixture() {
    const scope: AgentInvocationScope = {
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
    const caller: ProjectTaskCaller = {
        type: 'xpert',
        conversationId: scope.conversationId,
        executionId: scope.parentExecutionId,
        threadId: 'thread',
        xpertId: scope.callerXpertId,
        agentKey: 'main',
        sourceMessageId: 'tool-message'
    }
    const task: XpertProjectTask = Object.assign(new XpertProjectTask(), {
        id: randomUUID(),
        projectId: scope.projectId,
        tenantId: scope.tenantId,
        organizationId: scope.organizationId,
        kind: 'task' as const,
        revision: 1,
        status: 'todo' as const,
        title: 'Reconcile expenses',
        assigneeXpertId: randomUUID(),
        requirements: ['Totals match the receipts'],
        steps: [],
        predecessorIds: []
    })
    const target: AgentTarget = {
        bindingId: randomUUID(),
        revision: '1',
        provider: 'test',
        reference: 'finance',
        configuration: {}
    }
    const input: ProjectTaskDispatchInput = {
        requestId: randomUUID(),
        taskId: task.id,
        expectedRevision: 1,
        bindingId: target.bindingId,
        instructions: ''
    }
    const rows: XpertProjectTaskExecution[] = []
    const invocations: AgentInvocationEntity[] = []
    let committed = false
    const executionRepo = {
        find: jest.fn(async (options?: { where?: { taskId?: string } }) =>
            rows
                .filter((row) => !options?.where?.taskId || row.taskId === options.where.taskId)
                .sort((a, b) => b.attempt - a.attempt)
        ),
        create: jest.fn((value) => Object.assign(new XpertProjectTaskExecution(), value)),
        save: jest.fn(async (value: XpertProjectTaskExecution) => {
            rows.push(value)
            return value
        }),
        update: jest.fn(async (where, value) => {
            Object.assign(
                rows.find((row) => row.id === where.id),
                value
            )
        }),
        createQueryBuilder: jest.fn(() => {
            const query = {
                addSelect: jest.fn(() => query),
                where: jest.fn(() => query),
                getOne: jest.fn(async () => rows.find((row) => row.dispatchRequestId === input.requestId))
            }
            return query
        })
    }
    const taskRepo = {
        findOne: jest.fn(async () => task),
        find: jest.fn(async () => []),
        save: jest.fn(async (value: XpertProjectTask) => {
            value.revision++
            return value
        })
    }
    const projectRepo = { findOne: jest.fn(async () => ({ id: scope.projectId, status: 'active' })) }
    const invocationRepo = {
        find: jest.fn(async () => invocations),
        findOneBy: jest.fn(async () => invocations[0] ?? null)
    }
    const manager = {
        getRepository: (entity: unknown) => {
            if (entity === XpertProjectTaskExecution) return executionRepo
            if (entity === XpertProjectTask) return taskRepo
            if (entity === XpertProject) return projectRepo
            if (entity === AgentInvocationEntity) return invocationRepo
            throw new Error('Unexpected entity')
        },
        transaction: jest.fn(async (callback) => {
            const result = await callback(manager)
            committed = true
            return result
        })
    }
    const start = jest.fn(async (request: AgentInvocationRequest): Promise<AgentInvocation> => {
        expect(committed).toBe(true)
        const reserved = rows.filter((row) => row.dispatchRequestId === input.requestId)
        expect(reserved).toHaveLength(1)
        const invocation: AgentInvocation = {
            id: agentInvocationId(reserved[0].dispatchIntent.scope, request.callId),
            revision: 2,
            scope: structuredClone(reserved[0].dispatchIntent.scope),
            request,
            status: 'running',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        }
        invocations[0] = Object.assign(new AgentInvocationEntity(), { id: invocation.id, invocation })
        return invocation
    })
    const factory = {
        resolveInvocationIdentityScope: jest.fn(async (value: AgentInvocationScope) => ({ ...value })),
        resolveBackgroundTarget: jest.fn(async (_scope: AgentInvocationScope, _bindingId: string) => target),
        resolveGroupTarget: jest.fn(async () => target),
        createCapturedApi: jest.fn(() => ({ start }))
    }
    const reviews = { assertSupported: jest.fn(), executionInstructions: jest.fn() }
    const context = {
        enabledProjectSkillNames: jest.fn(async (): Promise<string[]> => []),
        resolve: jest.fn(async () => scope),
        assertResponsibleAssistant: jest.fn()
    }
    const bindings = { resolveCurrentById: jest.fn(async (id: string) => ({ id })) }
    const module = await Test.createTestingModule({
        providers: [
            ProjectTaskDispatchService,
            ProjectTaskCardProvider,
            { provide: ProjectTaskReportFilesService, useValue: { prepare: jest.fn(async () => undefined) } },
            { provide: DataSource, useValue: {} },
            { provide: XpertProjectAccessService, useValue: {} },
            { provide: getRepositoryToken(XpertProjectTaskExecution), useValue: { ...executionRepo, manager } },
            { provide: ProjectTaskRuntimeContextService, useValue: context },
            { provide: AgentInvocationFactoryService, useValue: factory },
            { provide: ProjectReviewEnvironment, useValue: reviews },
            { provide: XpertProjectXpertBindingService, useValue: bindings }
        ]
    }).compile()
    return {
        service: module.get(ProjectTaskDispatchService),
        reviews,
        scope,
        caller,
        input,
        task,
        rows,
        target,
        factory,
        context,
        bindings,
        start,
        projectRepo,
        taskRepo,
        invocations,
        invocationRepo,
        executionRepo
    }
}

describe('explicit Project task delegation', () => {
    beforeAll(async () => {
        await i18next.init({ lng: 'en' })
    })

    it('rejects an incorrect task revision with the exact current value without reserving or starting work', async () => {
        const f = await fixture()
        f.task.revision = 28
        f.input.expectedRevision = 31
        await expect(f.service.dispatch(f.scope.projectId, f.input, f.caller)).rejects.toThrow(
            'Dispatch expected task revision 31, but the current task revision is 28.'
        )
        expect(f.rows).toHaveLength(0)
        expect(f.start).not.toHaveBeenCalled()
        expect(f.task.revision).toBe(28)
        expect(f.taskRepo.save).not.toHaveBeenCalled()
    })

    function previousImplementation(f: Awaited<ReturnType<typeof fixture>>) {
        const reviewer = { bindingId: randomUUID(), mode: 'execution' as const }
        const previous = Object.assign(new XpertProjectTaskExecution(), {
            id: randomUUID(),
            taskId: f.task.id,
            projectId: f.scope.projectId,
            tenantId: f.scope.tenantId,
            organizationId: f.scope.organizationId,
            createdById: f.scope.userId,
            attempt: 1,
            status: 'failed',
            dispatchRequestId: randomUUID(),
            purpose: { type: 'implementation' as const, reviewer }
        })
        f.rows.push(previous)
        return { previous, reviewer }
    }

    it('inherits and reauthorizes the assigned reviewer on a new attempt without changing replay input', async () => {
        const f = await fixture()
        const { reviewer } = previousImplementation(f)
        const first = await f.service.dispatch(f.scope.projectId, f.input, f.caller)
        expect(f.factory.resolveBackgroundTarget).toHaveBeenCalledWith(f.scope, reviewer.bindingId)
        const row = f.rows.find((row) => row.id === first.taskExecutionId)
        expect(row.purpose).toMatchObject({ type: 'implementation', reviewer })
        expect(row.dispatchIntent.input).toEqual(f.input)
        expect(row.dispatchIntent.request.input.prompt).toContain('independent reviewer is assigned')
        const replay = await f.service.dispatch(f.scope.projectId, f.input, f.caller)
        expect(replay.taskExecutionId).toBe(first.taskExecutionId)
        expect(f.rows).toHaveLength(2)
        expect(f.start.mock.calls[1][0]).toEqual(f.start.mock.calls[0][0])
        expect(f.executionRepo.find).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    projectId: f.scope.projectId,
                    taskId: f.task.id,
                    tenantId: f.scope.tenantId,
                    organizationId: f.scope.organizationId
                }
            })
        )
    })

    it('rejects a revoked inherited reviewer before reserving or starting another attempt', async () => {
        const f = await fixture()
        const { reviewer } = previousImplementation(f)
        f.factory.resolveBackgroundTarget.mockImplementation(async (_scope, bindingId) => {
            if (bindingId === reviewer.bindingId) throw new Error('Reviewer revoked')
            return f.target
        })
        await expect(f.service.dispatch(f.scope.projectId, f.input, f.caller)).rejects.toThrow('Reviewer revoked')
        expect(f.executionRepo.save).not.toHaveBeenCalled()
        expect(f.start).not.toHaveBeenCalled()
    })

    it('reauthorizes a replay against its pinned reviewer even after a later assignment changes', async () => {
        const f = await fixture()
        const { previous, reviewer } = previousImplementation(f)
        const first = await f.service.dispatch(f.scope.projectId, f.input, f.caller)
        const replacement = { bindingId: randomUUID(), mode: 'evidence_only' as const }
        f.rows.push(
            Object.assign(new XpertProjectTaskExecution(), previous, {
                id: randomUUID(),
                attempt: 3,
                dispatchRequestId: randomUUID(),
                purpose: { type: 'implementation', reviewer: replacement }
            })
        )
        f.factory.resolveBackgroundTarget.mockClear()
        const replay = await f.service.dispatch(f.scope.projectId, f.input, f.caller)
        expect(replay.taskExecutionId).toBe(first.taskExecutionId)
        expect(f.rows).toHaveLength(3)
        expect(f.factory.resolveBackgroundTarget).toHaveBeenCalledWith(f.scope, reviewer.bindingId)
        expect(f.factory.resolveBackgroundTarget).not.toHaveBeenCalledWith(f.scope, replacement.bindingId)
        expect(f.start.mock.calls[1][0]).toEqual(f.start.mock.calls[0][0])

        f.factory.resolveBackgroundTarget.mockImplementation(async (_scope, bindingId) => {
            if (bindingId === reviewer.bindingId) throw new Error('Pinned reviewer revoked')
            return f.target
        })
        const startsBeforeRevocation = f.start.mock.calls.length
        await expect(f.service.dispatch(f.scope.projectId, f.input, f.caller)).rejects.toThrow(
            'Pinned reviewer revoked'
        )
        expect(f.start).toHaveBeenCalledTimes(startsBeforeRevocation)
        expect(f.rows).toHaveLength(3)
    })

    it('rejects an assignment changed during authorization rather than using the stale inherited reviewer', async () => {
        const f = await fixture()
        const { reviewer, previous } = previousImplementation(f)
        f.factory.resolveBackgroundTarget.mockImplementation(async (_scope, bindingId) => {
            if (bindingId === reviewer.bindingId)
                f.rows.push(
                    Object.assign(new XpertProjectTaskExecution(), previous, {
                        id: randomUUID(),
                        attempt: 2,
                        dispatchRequestId: randomUUID()
                    })
                )
            return f.target
        })
        await expect(f.service.dispatch(f.scope.projectId, f.input, f.caller)).rejects.toThrow()
        expect(f.executionRepo.save).not.toHaveBeenCalled()
        expect(f.start).not.toHaveBeenCalled()
    })

    it('still accepts an explicitly reassigned and authorized reviewer', async () => {
        const f = await fixture()
        previousImplementation(f)
        const reviewer = { bindingId: randomUUID(), mode: 'evidence_only' as const }
        const result = await f.service.dispatch(
            f.scope.projectId,
            { ...f.input, purpose: { type: 'implementation', reviewer } },
            f.caller
        )
        expect(f.rows.find((row) => row.id === result.taskExecutionId).purpose).toMatchObject({ reviewer })
        expect(f.reviews.assertSupported).toHaveBeenCalledWith(f.target, 'evidence_only')
    })

    it('preflights an assigned reviewer through the Runtime before implementation reservation', async () => {
        const f = await fixture()
        const reviewer = { bindingId: randomUUID(), mode: 'evidence_only' as const }
        f.reviews.assertSupported.mockImplementation(() => {
            throw new Error('Reviewer not available')
        })
        await expect(
            f.service.dispatch(
                f.scope.projectId,
                { ...f.input, purpose: { type: 'implementation', reviewer } },
                f.caller
            )
        ).rejects.toThrow('Reviewer not available')
        expect(f.factory.resolveBackgroundTarget).toHaveBeenCalledWith(f.scope, reviewer.bindingId)
        expect(f.reviews.assertSupported).toHaveBeenCalledWith(f.target, reviewer.mode)
        expect(f.executionRepo.save).not.toHaveBeenCalled()
        expect(f.start).not.toHaveBeenCalled()
    })
    it('reserves canonical invocation identity while retaining the admitting execution in its intent', async () => {
        const f = await fixture()
        const canonical = { ...f.scope, parentExecutionId: randomUUID() }
        f.factory.resolveInvocationIdentityScope.mockResolvedValue(canonical)
        f.start.mockImplementation(async (request) => ({
            id: agentInvocationId(canonical, request.callId),
            scope: canonical,
            request,
            revision: 1,
            status: 'running',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        }))
        const result = await f.service.dispatch(f.scope.projectId, f.input, f.caller)
        expect(result.invocationId).toBe(agentInvocationId(canonical, `project-task:${f.input.requestId}`))
        expect(f.rows[0].invocationId).toBe(result.invocationId)
        const intent = f.service.intent(f.rows[0])
        expect(intent.scope.parentExecutionId).toBe(f.scope.parentExecutionId)
        expect(intent.invocationParentExecutionId).toBe(canonical.parentExecutionId)
        expect(f.rows[0].dispatchState).toBe('submitted')
    })
    it.each(['id', 'scope', 'request'] as const)(
        'refuses a returned %s mismatch instead of submitting an untraceable attempt',
        async (field) => {
            const f = await fixture()
            const original = f.start.getMockImplementation()
            f.start.mockImplementation(async (request) => {
                const result = await original(request)
                if (field === 'id') return { ...result, id: randomUUID() }
                if (field === 'scope') return { ...result, scope: { ...result.scope, parentExecutionId: randomUUID() } }
                return { ...result, request: { ...result.request, input: { prompt: 'Different work' } } }
            })
            await expect(f.service.dispatch(f.scope.projectId, f.input, f.caller)).rejects.toThrow()
            expect(f.rows[0].dispatchState).toBe('pending')
        }
    )
    it('keeps a canonical unknown receipt after a resumed launch throws', async () => {
        const f = await fixture()
        const canonical = { ...f.scope, parentExecutionId: randomUUID() }
        f.factory.resolveInvocationIdentityScope.mockResolvedValue(canonical)
        f.start.mockImplementation(async (request) => {
            const invocation: AgentInvocation = {
                id: agentInvocationId(canonical, request.callId),
                scope: canonical,
                request,
                revision: 1,
                status: 'unknown',
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
            }
            f.invocations[0] = Object.assign(new AgentInvocationEntity(), { id: invocation.id, invocation })
            throw new Error('Ambiguous external result')
        })
        const result = await f.service.dispatch(f.scope.projectId, f.input, f.caller)
        expect(result.status).toBe('unknown')
        expect(result.invocationId).toBe(f.rows[0].invocationId)
        expect(f.start).toHaveBeenCalledTimes(1)
    })
    it('does not reinterpret a legacy intent whose current canonical identity no longer matches', async () => {
        const f = await fixture()
        await f.service.dispatch(f.scope.projectId, f.input, f.caller)
        delete f.rows[0].dispatchIntent.invocationParentExecutionId
        f.factory.resolveInvocationIdentityScope.mockResolvedValue({ ...f.scope, parentExecutionId: randomUUID() })
        await expect(f.service.dispatch(f.scope.projectId, f.input, f.caller)).rejects.toThrow()
        expect(f.start).toHaveBeenCalledTimes(1)
    })
    it('keeps an existing responsible Assistant when the caller delegates to an external Runtime', async () => {
        const f = await fixture()
        const owner = f.task.assigneeXpertId
        await f.service.dispatch(f.scope.projectId, f.input, f.caller)
        expect(f.rows[0].xpertId).toBe(owner)
        expect(f.task.assigneeXpertId).toBe(owner)
        expect(f.taskRepo.save).not.toHaveBeenCalled()
        expect(f.bindings.resolveCurrentById).not.toHaveBeenCalled()
    })
    it('defaults an unassigned group task to its executing expert', async () => {
        const f = await fixture()
        f.task.assigneeXpertId = null
        f.target.reference = randomUUID()
        f.target.provider = 'xpert-task'
        f.target.configuration = {
            executionContext: {
                type: 'group_member',
                groupId: randomUUID(),
                participantId: f.target.bindingId,
                sourceParticipantId: randomUUID(),
                projectId: f.scope.projectId
            }
        }
        const input = {
            ...f.input,
            bindingId: undefined,
            target: { type: 'group_member' as const, participantId: f.target.bindingId }
        }
        await f.service.dispatch(f.scope.projectId, input, f.caller)
        expect(f.task.assigneeXpertId).toBe(f.target.reference)
        expect(f.rows[0].xpertId).toBe(f.target.reference)
        expect(f.task.assigneeXpertId).not.toBe(f.scope.callerXpertId)
    })
    it('resolves a historical caller to its current published Assistant before filling the owner', async () => {
        const f = await fixture()
        const currentId = randomUUID()
        f.task.assigneeXpertId = null
        f.bindings.resolveCurrentById.mockResolvedValueOnce({ id: currentId })
        await f.service.dispatch(f.scope.projectId, f.input, f.caller)
        expect(f.task.assigneeXpertId).toBe(currentId)
        expect(f.context.assertResponsibleAssistant).toHaveBeenCalledWith(f.scope, currentId)
        expect(f.rows[0].projectedTaskRevision).toBe(2)
    })
    it.each([
        { owner: 'current', revision: 1 },
        { owner: 'unassigned', revision: 2 },
        { owner: 'another', revision: 2 }
    ])(
        'normalizes a historical group executor while preserving its Runtime version ($owner owner)',
        async ({ owner, revision }) => {
            const f = await fixture()
            const currentId = randomUUID()
            const historicalId = randomUUID()
            if (owner === 'current') f.task.assigneeXpertId = currentId
            if (owner === 'unassigned') f.task.assigneeXpertId = null
            f.target.reference = historicalId
            f.target.revision = '2'
            f.target.provider = 'xpert-task'
            f.target.configuration = {
                executionContext: {
                    type: 'group_member',
                    groupId: randomUUID(),
                    participantId: f.target.bindingId,
                    sourceParticipantId: randomUUID(),
                    projectId: f.scope.projectId
                }
            }
            f.bindings.resolveCurrentById.mockResolvedValue({ id: currentId })
            const input = {
                ...f.input,
                bindingId: undefined,
                target: { type: 'group_member' as const, participantId: f.target.bindingId }
            }
            const first = await f.service.dispatch(f.scope.projectId, input, f.caller)
            const replay = await f.service.dispatch(f.scope.projectId, input, f.caller)
            expect(f.task.assigneeXpertId).toBe(currentId)
            expect(f.task.revision).toBe(revision)
            expect(f.rows).toHaveLength(1)
            expect(f.rows[0]).toMatchObject({
                xpertId: currentId,
                projectedTaskRevision: revision,
                dispatchIntent: { request: { target: { reference: historicalId, revision: '2' } } }
            })
            expect(f.context.assertResponsibleAssistant).toHaveBeenCalledWith(f.scope, currentId)
            expect(f.start.mock.calls[0][0].target).toEqual(f.target)
            expect(f.start.mock.calls[1][0]).toEqual(f.start.mock.calls[0][0])
            expect(replay.taskExecutionId).toBe(first.taskExecutionId)
        }
    )
    it.each([false, true])(
        'rejects an unresolved group expert without falling back to another owner (unassigned: %s)',
        async (unassigned) => {
            const f = await fixture()
            if (unassigned) f.task.assigneeXpertId = null
            const originalOwner = f.task.assigneeXpertId
            f.target.reference = randomUUID()
            f.target.provider = 'xpert-task'
            f.target.configuration = {
                executionContext: {
                    type: 'group_member',
                    groupId: randomUUID(),
                    participantId: f.target.bindingId,
                    sourceParticipantId: randomUUID(),
                    projectId: f.scope.projectId
                }
            }
            f.bindings.resolveCurrentById.mockImplementation(async (id) => (id === f.target.reference ? null : { id }))
            const input = {
                ...f.input,
                bindingId: undefined,
                target: { type: 'group_member' as const, participantId: f.target.bindingId }
            }
            await expect(f.service.dispatch(f.scope.projectId, input, f.caller)).rejects.toMatchObject({ status: 409 })
            expect(f.task.assigneeXpertId).toBe(originalOwner)
            expect(f.task.revision).toBe(1)
            expect(f.taskRepo.save).not.toHaveBeenCalled()
            expect(f.rows).toHaveLength(0)
            expect(f.start).not.toHaveBeenCalled()
        }
    )
    it.each(['revision', 'requirements', 'membership', 'unpublished'])(
        'does not save default responsibility when %s validation fails',
        async (reason) => {
            const f = await fixture()
            f.task.assigneeXpertId = null
            if (reason === 'revision') f.input.expectedRevision++
            if (reason === 'requirements') f.task.requirements = []
            if (reason === 'membership')
                f.context.assertResponsibleAssistant.mockRejectedValueOnce(new Error('Revoked'))
            if (reason === 'unpublished') f.bindings.resolveCurrentById.mockResolvedValueOnce(null)
            await expect(f.service.dispatch(f.scope.projectId, f.input, f.caller)).rejects.toThrow()
            expect(f.task.assigneeXpertId).toBeNull()
            expect(f.taskRepo.save).not.toHaveBeenCalled()
            expect(f.rows).toHaveLength(0)
            expect(f.start).not.toHaveBeenCalled()
        }
    )
    it.each(['codex-computer', 'opencode'])(
        'defaults an unassigned task to the current Assistant before %s delegation and replays once',
        async (provider) => {
            const f = await fixture()
            f.target.provider = provider
            f.task.assigneeXpertId = null
            await f.service.dispatch(f.scope.projectId, f.input, f.caller)
            await f.service.dispatch(f.scope.projectId, f.input, f.caller)
            expect(f.rows).toHaveLength(1)
            expect(f.task.assigneeXpertId).toBe(f.scope.callerXpertId)
            expect(f.rows[0].xpertId).toBe(f.scope.callerXpertId)
            expect(f.context.assertResponsibleAssistant).toHaveBeenCalledWith(f.scope, f.scope.callerXpertId)
        }
    )
    it('does not infer ownership for the Project general agent or legacy unassigned attempts', async () => {
        const f = await fixture()
        f.scope.callerType = 'project_agent'
        delete f.scope.callerXpertId
        f.task.assigneeXpertId = null
        await expect(f.service.dispatch(f.scope.projectId, f.input, f.caller)).rejects.toMatchObject({ status: 409 })
        expect(f.start).not.toHaveBeenCalled()
        const legacy = await fixture()
        await legacy.service.dispatch(legacy.scope.projectId, legacy.input, legacy.caller)
        legacy.rows[0].xpertId = null
        legacy.start.mockClear()
        await expect(
            legacy.service.dispatch(legacy.scope.projectId, legacy.input, legacy.caller)
        ).rejects.toMatchObject({ status: 409 })
        expect(legacy.start).not.toHaveBeenCalled()
        expect(legacy.rows[0].xpertId).toBeNull()
    })
    it('rejects a revoked or out-of-project assignee before launch and on replay', async () => {
        const f = await fixture()
        f.context.assertResponsibleAssistant.mockRejectedValueOnce(new Error('Not a project member'))
        await expect(f.service.dispatch(f.scope.projectId, f.input, f.caller)).rejects.toThrow('Not a project member')
        expect(f.rows).toHaveLength(0)
        expect(f.start).not.toHaveBeenCalled()
        await f.service.dispatch(f.scope.projectId, f.input, f.caller)
        f.start.mockClear()
        f.context.assertResponsibleAssistant.mockRejectedValueOnce(new Error('Membership revoked'))
        await expect(f.service.dispatch(f.scope.projectId, f.input, f.caller)).rejects.toThrow('Membership revoked')
        expect(f.rows).toHaveLength(1)
        expect(f.start).not.toHaveBeenCalled()
    })
    it('updates responsibility to an explicitly selected group executor, preserving the task execution ledger', async () => {
        const f = await fixture()
        const target = { type: 'group_member' as const, participantId: f.target.bindingId }
        f.target.provider = 'xpert-task'
        f.target.configuration = {
            executionContext: {
                type: 'group_member',
                groupId: randomUUID(),
                participantId: f.target.bindingId,
                sourceParticipantId: randomUUID(),
                projectId: f.scope.projectId
            }
        }
        await expect(f.service.dispatch(f.scope.projectId, { ...f.input, target }, f.caller)).rejects.toThrow()
        const input = { ...f.input, bindingId: undefined, target }
        const receipt = await f.service.dispatch(f.scope.projectId, input, f.caller)
        expect(f.task.assigneeXpertId).toBe(f.target.reference)
        expect(f.taskRepo.save).toHaveBeenCalledTimes(1)
        expect(f.factory.resolveBackgroundTarget).not.toHaveBeenCalled()
        expect(f.factory.resolveGroupTarget).toHaveBeenCalledWith(f.scope, target.participantId)
        expect(f.rows[0]).toMatchObject({
            xpertId: f.task.assigneeXpertId,
            invocationId: receipt.invocationId,
            dispatchState: 'submitted'
        })
        await f.service.dispatch(f.scope.projectId, input, f.caller)
        expect(f.rows).toHaveLength(1)
        expect(f.start.mock.calls[1][0]).toEqual(f.start.mock.calls[0][0])
    })
    it('enforces predecessor completion for group targets before creating an attempt', async () => {
        const f = await fixture()
        f.target.provider = 'xpert-task'
        f.target.configuration = {
            executionContext: {
                type: 'group_member',
                groupId: randomUUID(),
                participantId: f.target.bindingId,
                sourceParticipantId: randomUUID(),
                projectId: f.scope.projectId
            }
        }
        f.task.assigneeXpertId = f.target.reference
        f.task.predecessorIds = [randomUUID()]
        const input = {
            ...f.input,
            bindingId: undefined,
            target: { type: 'group_member' as const, participantId: f.target.bindingId }
        }
        await expect(f.service.dispatch(f.scope.projectId, input, f.caller)).rejects.toThrow()
        expect(f.rows).toHaveLength(0)
        expect(f.start).not.toHaveBeenCalled()
        f.taskRepo.find.mockResolvedValue([
            Object.assign(new XpertProjectTask(), { id: f.task.predecessorIds[0], status: 'done' })
        ])
        await f.service.dispatch(f.scope.projectId, input, f.caller)
        expect(f.rows).toHaveLength(1)
    })
    it('pins output selection for either CLI and rejects changed delivery on replay or recovery', async () => {
        for (const provider of ['opencode', 'codex-computer']) {
            const f = await fixture()
            f.target.provider = provider
            f.input.delivery = { mode: 'files', paths: ['report.txt'] }
            await f.service.dispatch(f.scope.projectId, f.input, f.caller)
            expect(f.start.mock.calls[0][0].input.delivery).toEqual(f.input.delivery)
            await expect(
                f.service.dispatch(
                    f.scope.projectId,
                    { ...f.input, delivery: { mode: 'files', paths: ['other.txt'] } },
                    f.caller
                )
            ).rejects.toThrow()
            f.rows[0].dispatchIntent.request.input.delivery = { mode: 'files', paths: ['other.txt'] }
            expect(() => f.service.intent(f.rows[0])).toThrow()
        }
    })
    it('commits a pinned implementation attempt before launching and returns all three identities', async () => {
        const f = await fixture()
        const receipt = await f.service.dispatch(f.scope.projectId, f.input, f.caller)
        expect(receipt.card).toMatchObject({
            resource: { namespace: 'platform.project-tasks', type: 'execution', id: receipt.taskExecutionId },
            open: {
                target: 'workbench.view',
                viewKey: codingExecutionViewKey,
                selectionId: receipt.invocationId
            }
        })
        expect(receipt).toMatchObject({
            projectTaskId: f.task.id,
            taskExecutionId: f.rows[0].id,
            invocationId: f.invocations[0].id,
            status: 'running'
        })
        expect(f.rows[0].agentExecutionId).toBeUndefined()
        expect(f.rows[0].startedAt).toBeUndefined()
        expect(f.task.status).toBe('todo')
        expect(f.rows[0].dispatchIntent.request.dispatch.projectTask.purpose).toEqual({ type: 'implementation' })
        expect(f.start.mock.calls[0][0].input.prompt).toContain('Totals match the receipts')
        expect(f.projectRepo.findOne).toHaveBeenCalledWith(
            expect.objectContaining({ lock: { mode: 'pessimistic_write' } })
        )
    })
    it('reuses the saved scope and attempt after the parent moves to a new turn', async () => {
        const f = await fixture()
        const first = await f.service.dispatch(f.scope.projectId, f.input, f.caller)
        const oldExecution = f.scope.parentExecutionId
        f.scope.parentExecutionId = randomUUID()
        f.caller.executionId = f.scope.parentExecutionId
        const second = await f.service.dispatch(f.scope.projectId, f.input, f.caller)
        expect(f.rows).toHaveLength(1)
        expect(second.taskExecutionId).toBe(first.taskExecutionId)
        expect(f.factory.createCapturedApi).toHaveBeenLastCalledWith(
            expect.objectContaining({ parentExecutionId: oldExecution })
        )
        expect(f.start.mock.calls[0][0]).toEqual(f.start.mock.calls[1][0])
    })
    it.each(
        ['codex-computer', 'qwen-computer', 'opencode', 'external-test-runtime', 'xpert-task'].flatMap((provider) =>
            ['native report', 'pinned legacy rework'].map((source) => ({ provider, source }))
        )
    )(
        'waits for the named Project skill before reserving a rewritten retry: $provider / $source',
        async ({ provider, source }) => {
            const f = await fixture()
            f.target.provider = provider
            const first = await f.service.dispatch(f.scope.projectId, f.input, f.caller)
            const invocation = f.invocations[0].invocation
            invocation.status = 'succeeded'
            invocation.result = {
                text:
                    source === 'native report'
                        ? 'PROJECT_SKILLS_REQUIRED=["plugin-development","platform-environment"]\nNo candidate was produced.'
                        : 'The environment is not ready.'
            }
            if (source === 'pinned legacy rework') {
                Object.assign(f.task, {
                    decisions: [
                        {
                            outcome: 'rework',
                            implementationExecutionId: first.taskExecutionId,
                            rationale:
                                "Implementation is blocked due to missing 'platform-environment' skill in the execution context."
                        }
                    ]
                })
            }
            f.input.requestId = randomUUID()
            f.input.instructions = 'Try to continue using the installed skills.'
            f.context.enabledProjectSkillNames.mockResolvedValue(['plugin-development'])
            await expect(f.service.dispatch(f.scope.projectId, f.input, f.caller)).rejects.toThrow(
                /platform-environment/
            )
            expect(f.rows).toHaveLength(1)
            f.context.enabledProjectSkillNames.mockResolvedValue(['plugin-development', 'platform-environment'])
            const retry = await f.service.dispatch(f.scope.projectId, f.input, f.caller)
            expect(retry.taskExecutionId).not.toBe(first.taskExecutionId)
        }
    )
    it.each(['unchanged', 'new instructions', 'failed attempt'])(
        'compares a new implementation delegation against its last returned result: %s',
        async (change) => {
            const f = await fixture()
            await f.service.dispatch(f.scope.projectId, f.input, f.caller)
            f.invocations[0].invocation.status = change === 'failed attempt' ? 'failed' : 'succeeded'
            f.input.requestId = randomUUID()
            if (change === 'new instructions')
                f.input.instructions = 'Fix the duplicate-borrow assertion in the returned evidence.'
            const next = f.service.dispatch(f.scope.projectId, f.input, {
                ...f.caller,
                sourceMessageId: 'new-tool-call'
            })
            if (change === 'unchanged') {
                await expect(next).rejects.toMatchObject({ status: 409 })
                expect(f.rows).toHaveLength(1)
                expect(f.start).toHaveBeenCalledTimes(1)
            } else {
                await expect(next).resolves.toHaveProperty('taskExecutionId')
                expect(f.start).toHaveBeenCalledTimes(2)
            }
        }
    )

    it('rejects a reused key with changed instructions, target version, or calling conversation', async () => {
        const f = await fixture()
        await f.service.dispatch(f.scope.projectId, f.input, f.caller)
        await expect(
            f.service.dispatch(f.scope.projectId, { ...f.input, instructions: 'Change goal' }, f.caller)
        ).rejects.toThrow()
        f.target.revision = '2'
        await expect(f.service.dispatch(f.scope.projectId, f.input, f.caller)).rejects.toThrow()
        f.target.revision = '1'
        f.scope.conversationId = randomUUID()
        await expect(f.service.dispatch(f.scope.projectId, f.input, f.caller)).rejects.toThrow()
        expect(f.start).toHaveBeenCalledTimes(1)
    })
    it.each(['provider', 'revision', 'requirements', 'dependencies', 'state', 'summary'])(
        'rejects invalid %s before reservation',
        async (kind) => {
            const f = await fixture()
            if (kind === 'provider') f.task.providerKey = 'business'
            if (kind === 'revision') f.task.revision = 2
            if (kind === 'requirements') f.task.requirements = []
            if (kind === 'dependencies') f.task.predecessorIds = [randomUUID()]
            if (kind === 'state') f.task.status = 'cancelled'
            if (kind === 'summary') f.task.kind = 'summary'
            await expect(f.service.dispatch(f.scope.projectId, f.input, f.caller)).rejects.toThrow()
            expect(f.rows).toHaveLength(0)
            expect(f.start).not.toHaveBeenCalled()
        }
    )
    it.each(['running', 'waiting', 'cancelling', 'unknown', 'missing'])(
        'blocks another project dispatch while the previous invocation is %s',
        async (status) => {
            const f = await fixture()
            f.rows.push(
                Object.assign(new XpertProjectTaskExecution(), {
                    id: randomUUID(),
                    taskId: randomUUID(),
                    agentExecutionId: f.caller.executionId,
                    task: Object.assign(new XpertProjectTask(), { controlKind: 'pipeline' }),
                    invocationId: randomUUID()
                })
            )
            if (status !== 'missing')
                f.invocations.push(
                    Object.assign(new AgentInvocationEntity(), {
                        id: f.rows[0].invocationId,
                        invocation: { status }
                    })
                )
            await expect(f.service.dispatch(f.scope.projectId, f.input, f.caller)).rejects.toThrow()
            expect(f.start).not.toHaveBeenCalled()
        }
    )
    it.each(['queued', 'running'] as const)(
        'lets a %s native Pipeline coordinator dispatch work without allowing a second runtime',
        async (status) => {
            const f = await fixture()
            f.rows.push(
                Object.assign(new XpertProjectTaskExecution(), {
                    id: randomUUID(),
                    taskId: randomUUID(),
                    status,
                    agentExecutionId: f.caller.executionId,
                    task: Object.assign(new XpertProjectTask(), { controlKind: 'pipeline' })
                })
            )
            const result = await f.service.dispatch(f.scope.projectId, f.input, f.caller)
            expect(result.status).toBe('running')
            expect(f.executionRepo.find).toHaveBeenCalledWith(expect.objectContaining({ relations: ['task'] }))
            expect(f.start).toHaveBeenCalledTimes(1)
            await expect(
                f.service.dispatch(f.scope.projectId, { ...f.input, requestId: randomUUID() }, f.caller)
            ).rejects.toThrow()
            expect(f.start).toHaveBeenCalledTimes(1)
        }
    )
    it.each([
        { controlKind: 'ordinary', agentExecutionId: randomUUID() },
        { controlKind: 'provider', agentExecutionId: randomUUID() },
        { controlKind: 'pipeline', agentExecutionId: null },
        { controlKind: undefined, agentExecutionId: randomUUID() }
    ] as const)('retains reservations without a confirmed native Pipeline coordinator (%j)', async (state) => {
        const f = await fixture()
        f.rows.push(
            Object.assign(new XpertProjectTaskExecution(), {
                id: randomUUID(),
                taskId: randomUUID(),
                status: 'running',
                agentExecutionId: state.agentExecutionId,
                task: state.controlKind
                    ? Object.assign(new XpertProjectTask(), { controlKind: state.controlKind })
                    : undefined
            })
        )
        await expect(f.service.dispatch(f.scope.projectId, f.input, f.caller)).rejects.toThrow()
        expect(f.start).not.toHaveBeenCalled()
    })
    it('rejects revoked binding authorization even when an attempt already exists', async () => {
        const f = await fixture()
        await f.service.dispatch(f.scope.projectId, f.input, f.caller)
        f.factory.resolveBackgroundTarget.mockRejectedValue(new Error('Denied'))
        await expect(f.service.dispatch(f.scope.projectId, f.input, f.caller)).rejects.toThrow('Denied')
        expect(f.start).toHaveBeenCalledTimes(1)
    })
    it('returns the durable unknown receipt when launch acknowledgement is lost', async () => {
        const f = await fixture()
        f.start.mockImplementation(async (request) => {
            f.invocations.push(
                Object.assign(new AgentInvocationEntity(), {
                    id: f.rows[0].invocationId,
                    invocation: { id: f.rows[0].invocationId, scope: f.scope, request, status: 'unknown' }
                })
            )
            throw new Error('Receipt lost')
        })
        const receipt = await f.service.dispatch(f.scope.projectId, f.input, f.caller)
        expect(receipt.status).toBe('unknown')
        expect(f.rows).toHaveLength(1)
        expect(f.rows[0].startedAt).toBeUndefined()
    })
    it('retains the pending intent if the host fails before invocation reservation', async () => {
        const f = await fixture()
        f.start.mockRejectedValueOnce(new Error('Store unavailable'))
        await expect(f.service.dispatch(f.scope.projectId, f.input, f.caller)).rejects.toThrow('Store unavailable')
        expect(f.rows[0].dispatchState).toBe('pending')
        const receipt = await f.service.dispatch(f.scope.projectId, f.input, f.caller)
        expect(receipt.taskExecutionId).toBe(f.rows[0].id)
        expect(f.rows).toHaveLength(1)
    })
})

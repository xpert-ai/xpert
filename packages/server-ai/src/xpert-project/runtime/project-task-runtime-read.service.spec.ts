import { RequestContext } from '@xpert-ai/plugin-sdk'
import { projectAuthorization } from '../../authorization/project-authorization.test-fixture'
import { ControlProjectTaskExecutionCommand } from '../commands/control-project-task-execution.command'
jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { CommandBus } from '@nestjs/cqrs'
import i18next from 'i18next'
import { Repository } from 'typeorm'
import { AgentInvocationFactoryService } from '../../agent-invocation/invocation-factory.service'
import { XpertProjectTask } from '../entities/project-task.entity'
import { XpertProjectTaskDto } from '../dto/project-task.dto'
import { XpertProjectAccessService } from '../services/project-access.service'
import { ProjectTaskRuntimeContextService } from './project-task-runtime-context.service'
import { ProjectTaskRuntimeReadService } from './project-task-runtime-read.service'
import { projectTaskModelView } from '../plugins/project-tasks/task-result-context'

const taskId = '11111111-1111-4111-8111-111111111111'
const projectId = '22222222-2222-4222-8222-222222222222'
const invocationId = '33333333-3333-4333-8333-333333333333'
const attemptId = '44444444-4444-4444-8444-444444444444'
const purpose = {
    type: 'review',
    mode: 'execution',
    candidatePaths: ['plugin'],
    implementationExecutionId: '55555555-5555-4555-8555-555555555555',
    implementationInvocationId: invocationId,
    specificationDigest: `sha256:${'a'.repeat(64)}`,
    evidence: [{ type: 'invocation_result', invocationId, revision: 3 }]
}

function fixture(status = 'succeeded', executionBudget?: { maxDurationSeconds: number; deadline: string }) {
    const invocation = {
        id: invocationId,
        status,
        revision: 4,
        scope: {
            callerType: 'xpert',
            callerXpertId: 'worker',
            projectId,
            tenantId: 'tenant',
            organizationId: 'organization',
            userId: 'owner'
        },
        request: {
            input: { prompt: 'Pinned requirements and additional delegation instructions.' },
            target: { provider: 'codex-computer' },
            dispatch: { projectTask: { projectId, projectTaskId: taskId, taskExecutionId: attemptId } }
        },
        handle: executionBudget ? { runner: { tool: { id: 'codex', version: '1.0' }, executionBudget } } : undefined,
        result: { text: '' }
    }
    const inspect = jest.fn().mockResolvedValue(invocation)
    const assertCanRead = jest.fn().mockResolvedValue({
        project: { id: projectId, tenantId: 'tenant', organizationId: 'organization', status: 'active' },
        role: 'owner'
    })
    const assertCanEdit = jest.fn()
    const recoverDelivery = jest.fn().mockImplementation(async () => ({ ...invocation, revision: 5 }))
    const execute = jest.fn()
    const start = jest.fn()
    const findOneBy = jest.fn().mockResolvedValue({ id: invocationId, invocation })
    const repository = Object.assign(Object.create(Repository.prototype) as Repository<XpertProjectTask>, {
        find: jest.fn().mockResolvedValue([]),
        findOne: jest.fn().mockResolvedValue({
            id: taskId,
            projectId,
            title: 'Plugin',
            kind: 'task',
            parentTaskId: null,
            requirements: ['Works'],
            steps: [],
            executions: [{ id: attemptId, taskId, projectId, invocationId, attempt: 1, purpose }]
        }),
        manager: {
            find: jest.fn(async (_entity, options) =>
                (await repository.findOne({})).executions.filter((item) => item.id === options.where.id)
            ),
            getRepository: () => ({ findOneBy, find: jest.fn().mockResolvedValue([]) })
        }
    })
    const service = new ProjectTaskRuntimeReadService(
        repository,
        Object.assign(Object.create(XpertProjectAccessService.prototype) as XpertProjectAccessService, {
            assertCanRead,
            assertCanEdit
        }),
        Object.assign(Object.create(ProjectTaskRuntimeContextService.prototype) as ProjectTaskRuntimeContextService, {
            actor: () => ({ tenantId: 'tenant', organizationId: 'organization', userId: 'owner' })
        }),
        Object.assign(Object.create(AgentInvocationFactoryService.prototype) as AgentInvocationFactoryService, {
            createCapturedApi: () => ({ inspect, recoverDelivery, start })
        }),
        Object.assign(Object.create(CommandBus.prototype) as CommandBus, { execute }),
        projectAuthorization
    )
    return {
        service,
        execute,
        inspect,
        assertCanRead,
        assertCanEdit,
        recoverDelivery,
        start,
        findOneBy,
        invocation,
        repository
    }
}

beforeAll(async () => {
    await i18next.init({ lng: 'en' })
})

it('omits native pipeline identity in task detail and DTOs without altering ordinary tasks', async () => {
    const f = fixture()
    const task = await f.repository.findOne({})
    const identity = { agentKey: 'worker', threadId: 'branch' }
    Object.assign(task.executions[0], identity, { invocationId: undefined, agentExecutionId: 'run' })
    task.controlKind = 'pipeline'
    for (const view of [new XpertProjectTaskDto(task), await f.service.get(projectId, taskId)]) {
        expect(view.executions[0]).not.toHaveProperty('agentKey')
        expect(view.executions[0]).not.toHaveProperty('threadId')
    }
    task.controlKind = 'ordinary'
    expect(new XpertProjectTaskDto(task).executions[0]).toMatchObject(identity)
    expect((await f.service.get(projectId, taskId)).executions[0]).toMatchObject(identity)
})

it('keeps failure, stop and requested file context visible to the Assistant without deciding quality', async () => {
    const f = fixture('failed')
    Object.assign(f.invocation, { error: 'Usage limit reached', result: undefined })
    Object.assign(f.invocation.request.input, {
        delivery: { mode: 'files', paths: ['plan/proposal.md', 'plan/storyboard.md'] }
    })
    const result = projectTaskModelView(await f.service.get(projectId, taskId))
    expect(result).toMatchObject({
        executions: [
            {
                invocationStatus: 'failed',
                executionSettled: true,
                error: 'Usage limit reached',
                requestedDelivery: { mode: 'files', paths: ['plan/proposal.md', 'plan/storyboard.md'] },
                delivery: [],
                consumption: []
            }
        ]
    })
    expect(f.execute).not.toHaveBeenCalled()
    expect(f.start).not.toHaveBeenCalled()
})

it('does not present a failed execution with unconfirmed termination as settled', async () => {
    const f = fixture('failed')
    Object.assign(f.invocation, { completionEvidence: 2 })
    const result = await f.service.get(projectId, taskId)
    expect(result.executions[0]).toMatchObject({ invocationStatus: 'failed', executionSettled: false })
})

it('exposes bounded rejection diagnostics to the authorized caller without accepting the report', async () => {
    const f = fixture()
    const result = await f.service.get(projectId, taskId)
    expect(result.executions[0]).toMatchObject({
        reviewReport: null,
        reviewReportDiagnostic: {
            code: 'missing_report',
            issues: expect.arrayContaining([expect.objectContaining({ path: 'result.text' })])
        }
    })
    expect(f.findOneBy).toHaveBeenCalledWith({
        id: invocationId,
        tenantId: 'tenant',
        organizationId: 'organization',
        ownerId: 'owner'
    })
})

it.each(['queued', 'running', 'failed', 'cancelled'])(
    'does not diagnose report delivery for a %s invocation',
    async (status) => {
        const result = await fixture(status).service.get(projectId, taskId)
        expect(result.executions[0]).toMatchObject({ reviewReportDiagnostic: null })
    }
)

it('retains the read authorization boundary before reporting any diagnostic', async () => {
    const f = fixture()
    f.assertCanRead.mockRejectedValue(new Error('Denied'))
    await expect(f.service.get(projectId, taskId)).rejects.toThrow('Denied')
    expect(f.inspect).not.toHaveBeenCalled()
    expect(f.findOneBy).not.toHaveBeenCalled()
    expect(f.repository.findOne).not.toHaveBeenCalled()
    expect(f.repository.find).not.toHaveBeenCalled()
})

it('does not inspect or expose diagnostics for an invocation outside the current owner scope', async () => {
    const f = fixture()
    f.findOneBy.mockResolvedValue(null)
    const result = await f.service.get(projectId, taskId)
    expect(result.executions[0]).not.toHaveProperty('reviewReportDiagnostic')
    expect(f.inspect).not.toHaveBeenCalled()
})

it('rejects a mismatched invocation task reference before inspection or diagnostics', async () => {
    const f = fixture()
    f.invocation.request.dispatch.projectTask.projectTaskId = '55555555-5555-4555-8555-555555555555'
    await expect(f.service.get(projectId, taskId)).rejects.toThrow()
    expect(f.inspect).not.toHaveBeenCalled()
})

it('returns Markdown reports without extracting pass/fail or requiring fixed headings', async () => {
    const f = fixture()
    f.invocation.result.text = '# 实测记录\n尚未部署测试。'
    const result = await f.service.get(projectId, taskId)
    expect(result.executions[0]).toMatchObject({
        reviewReport: { format: 'markdown', markdown: f.invocation.result.text },
        reviewReportDiagnostic: null
    })
})

it('projects the pinned execution budget after authorization without inventing one for old receipts', async () => {
    const executionBudget = { maxDurationSeconds: 7200, deadline: '2026-11-11T12:00:00.000Z' }
    const f = fixture('succeeded', executionBudget)
    const result = await f.service.get(projectId, taskId)
    expect(result.executions[0].executionBudget).toEqual(executionBudget)
    const historical = await fixture().service.get(projectId, taskId)
    expect(historical.executions[0].executionBudget).toBeUndefined()
    f.assertCanRead.mockRejectedValue(new Error('Denied'))
    f.inspect.mockClear()
    await expect(f.service.get(projectId, taskId)).rejects.toThrow('Denied')
    expect(f.inspect).not.toHaveBeenCalled()
})

describe('delivery recovery after execution completion', () => {
    it.each(['review', 'implementation'])(
        'recovers a completed %s without reopening the task or restarting the CLI',
        async (type) => {
            const f = fixture()
            const task = await f.repository.findOne({})
            task.status = 'done'
            task.revision = 3
            Object.assign(task.executions[0], { purpose: type === 'review' ? purpose : { type: 'implementation' } })
            f.invocation.result.text = '# Checked\nThe original Markdown report.'
            const before = structuredClone(task)
            const request = { expectedRevision: 4, paths: ['output/report.md'] }
            const result = await f.service.recoverDelivery(projectId, taskId, attemptId, request)
            expect(result).toMatchObject({
                invocationId,
                revision: 5,
                status: 'succeeded',
                result: f.invocation.result
            })
            expect(f.recoverDelivery).toHaveBeenCalledWith(invocationId, request)
            expect(f.assertCanEdit).toHaveBeenCalledWith(projectId)
            expect(f.start).not.toHaveBeenCalled()
            expect(task).toEqual(before)
        }
    )

    it('keeps cancelled tasks closed to delivery recovery', async () => {
        const f = fixture()
        const task = await f.repository.findOne({})
        task.status = 'cancelled'
        await expect(f.service.recoverDelivery(projectId, taskId, attemptId, { expectedRevision: 4 })).rejects.toThrow()
        expect(f.recoverDelivery).not.toHaveBeenCalled()
    })

    it('requires current edit authorization before reading or recovering a result', async () => {
        const f = fixture()
        f.assertCanEdit.mockRejectedValue(new Error('Revoked'))
        await expect(f.service.recoverDelivery(projectId, taskId, attemptId, { expectedRevision: 4 })).rejects.toThrow(
            'Revoked'
        )
        expect(f.repository.findOne).not.toHaveBeenCalled()
        expect(f.inspect).not.toHaveBeenCalled()
        expect(f.recoverDelivery).not.toHaveBeenCalled()
    })

    it("cannot recover another owner's invocation", async () => {
        const f = fixture()
        f.findOneBy.mockResolvedValue(null)
        await expect(f.service.recoverDelivery(projectId, taskId, attemptId, { expectedRevision: 4 })).rejects.toThrow()
        expect(f.recoverDelivery).not.toHaveBeenCalled()
    })

    it('preserves the invocation revision conflict instead of dispatching another execution', async () => {
        const f = fixture()
        f.recoverDelivery.mockRejectedValue(new Error('ConcurrentUpdate'))
        await expect(f.service.recoverDelivery(projectId, taskId, attemptId, { expectedRevision: 3 })).rejects.toThrow(
            'ConcurrentUpdate'
        )
        expect(f.start).not.toHaveBeenCalled()
    })
})

describe('direct child task summaries', () => {
    it('lists only reviews bound to this implementation among its summary siblings', async () => {
        const f = fixture()
        const source = await f.repository.findOne({})
        source.parentTaskId = 'summary'
        const subject = {
            implementationTaskId: taskId,
            implementationExecutionId: attemptId,
            specificationDigest: 'digest'
        }
        f.repository.find.mockResolvedValueOnce([]).mockResolvedValueOnce([
            Object.assign(new XpertProjectTask(), {
                id: 'review',
                title: 'Review',
                kind: 'task',
                status: 'done',
                revision: 3,
                reviewSubject: subject
            }),
            Object.assign(new XpertProjectTask(), {
                id: 'other-review',
                reviewSubject: { ...subject, implementationTaskId: 'other' }
            })
        ])
        const result = await f.service.get(projectId, taskId)
        expect(result.reviewTasks).toEqual([
            { id: 'review', title: 'Review', kind: 'task', status: 'done', revision: 3, reviewSubject: subject }
        ])
        expect(f.repository.find).toHaveBeenNthCalledWith(2, {
            where: { projectId, tenantId: 'tenant', organizationId: 'organization', parentTaskId: 'summary' },
            select: ['id', 'name', 'title', 'kind', 'status', 'revision', 'reviewSubject'],
            order: { createdAt: 'ASC', id: 'ASC' },
            loadEagerRelations: false
        })
        expect(f.inspect).not.toHaveBeenCalled()
    })

    it('reuses the direct-child query for standalone implementation reviews', async () => {
        const f = fixture()
        const subject = {
            implementationTaskId: taskId,
            implementationExecutionId: attemptId,
            specificationDigest: 'digest'
        }
        f.repository.find.mockResolvedValue([
            Object.assign(new XpertProjectTask(), {
                id: 'review',
                name: 'Review',
                kind: 'task',
                status: 'blocked',
                revision: 2,
                reviewSubject: subject
            })
        ])
        const result = await f.service.get(projectId, taskId)
        expect(result.reviewTasks).toHaveLength(1)
        expect(result.childTasks[0]).not.toHaveProperty('reviewSubject')
        expect(f.repository.find).toHaveBeenCalledTimes(1)
        expect(f.inspect).not.toHaveBeenCalled()
    })

    it('scopes the query to the authorized parent and omits child requirements and execution results', async () => {
        const f = fixture()
        const children = [
            Object.assign(new XpertProjectTask(), {
                id: 'child-1',
                title: 'Implementation',
                name: 'Internal name',
                kind: 'task',
                status: 'review',
                revision: 3,
                requirements: ['Child requirements'],
                description: 'Detailed content',
                executions: [{ invocationId: 'child-invocation', result: 'Restricted child output' }]
            }),
            Object.assign(new XpertProjectTask(), {
                id: 'child-2',
                title: '',
                name: 'Nested summary',
                kind: 'summary',
                status: 'todo',
                revision: 1
            })
        ]
        f.repository.find.mockResolvedValue(children)
        const result = await f.service.get(projectId, taskId)
        expect(result.childTasks).toEqual([
            { id: 'child-1', title: 'Implementation', kind: 'task', status: 'review', revision: 3 },
            { id: 'child-2', title: 'Nested summary', kind: 'summary', status: 'todo', revision: 1 }
        ])
        expect(f.repository.find).toHaveBeenCalledTimes(1)
        expect(f.repository.find).toHaveBeenCalledWith({
            where: { projectId, tenantId: 'tenant', organizationId: 'organization', parentTaskId: taskId },
            select: ['id', 'name', 'title', 'kind', 'status', 'revision', 'reviewSubject'],
            order: { createdAt: 'ASC', id: 'ASC' },
            loadEagerRelations: false
        })
        // Only the requested task's invocation is inspected; child IDs do not grant result access.
        expect(f.inspect).not.toHaveBeenCalled()
        expect(f.findOneBy).toHaveBeenCalledTimes(1)
    })

    it('returns an empty array when the task has no children', async () => {
        const result = await fixture().service.get(projectId, taskId)
        expect(result.childTasks).toEqual([])
    })

    it('does not query children if the requested task does not exist in the current scope', async () => {
        const f = fixture()
        f.repository.findOne.mockResolvedValue(null)
        await expect(f.service.get(projectId, taskId)).rejects.toThrow()
        expect(f.repository.find).not.toHaveBeenCalled()
        expect(f.inspect).not.toHaveBeenCalled()
    })

    it('rejects an invalid task ID before querying the hierarchy', async () => {
        const f = fixture()
        await expect(f.service.get(projectId, 'invalid')).rejects.toThrow()
        expect(f.repository.findOne).not.toHaveBeenCalled()
        expect(f.repository.find).not.toHaveBeenCalled()
    })

    it('surfaces a child query failure rather than reporting an empty hierarchy', async () => {
        const f = fixture()
        f.repository.find.mockRejectedValue(new Error('Child query unavailable'))
        await expect(f.service.get(projectId, taskId)).rejects.toThrow('Child query unavailable')
    })

    it('returns current child state on a later read and rechecks access', async () => {
        const f = fixture()
        const child = { id: 'child', title: 'Implementation', kind: 'task', status: 'in_progress', revision: 1 }
        f.repository.find
            .mockResolvedValueOnce([child])
            .mockResolvedValueOnce([{ ...child, status: 'review', revision: 2 }])
        const before = await f.service.get(projectId, taskId)
        const after = await f.service.get(projectId, taskId)
        expect(before.childTasks[0]).toMatchObject({ status: 'in_progress', revision: 1 })
        expect(after.childTasks[0]).toMatchObject({ status: 'review', revision: 2 })
        f.assertCanRead.mockRejectedValueOnce(new Error('Revoked'))
        await expect(f.service.get(projectId, taskId)).rejects.toThrow('Revoked')
        expect(f.repository.find).toHaveBeenCalledTimes(2)
        expect(f.assertCanRead).toHaveBeenCalledTimes(3)
    })
})

describe('authorized result pages', () => {
    it.each(['queued', 'running', 'failed', 'cancelled'])(
        'distinguishes a %s invocation without a report from a missing task, even with a guessed revision',
        async (status) => {
            const f = fixture(status)
            f.findOneBy.mockResolvedValue({ id: invocationId, invocation: { ...f.invocation, result: undefined } })
            const input = { taskId, executionId: attemptId, expectedRevision: 999, offset: 0, limit: 6000 }
            await expect(f.service.readResult(projectId, input)).rejects.toThrow('has no result report')
            expect(f.inspect).not.toHaveBeenCalled()
            expect(f.start).not.toHaveBeenCalled()
            await expect(f.service.readResult(projectId, { ...input, source: 'prompt' })).resolves.toMatchObject({
                text: f.invocation.request.input.prompt
            })
            f.assertCanRead.mockRejectedValueOnce(new Error('Revoked'))
            await expect(f.service.readResult(projectId, input)).rejects.toThrow('Revoked')
        }
    )
    it('distinguishes an authorized stage without an invocation from a missing or restricted report', async () => {
        const f = fixture()
        const task = await f.repository.findOne({})
        task.executions[0].invocationId = null
        const input = { taskId, executionId: attemptId, expectedRevision: 0, offset: 0, limit: 6000 }
        await expect(f.service.readResult(projectId, input)).rejects.toThrow('no delegated Runtime invocation')
        await expect(f.service.readResult(projectId, { ...input, source: 'prompt' })).rejects.toMatchObject({
            status: 409
        })
        expect(f.inspect).not.toHaveBeenCalled()
        expect(f.findOneBy).not.toHaveBeenCalled()
        f.assertCanRead.mockRejectedValueOnce(new Error('Revoked'))
        await expect(f.service.readResult(projectId, input)).rejects.toThrow('Revoked')
    })

    it('reads the immutable authorized prompt across live observation revisions without polling', async () => {
        const f = fixture('failed')
        const input = {
            taskId,
            executionId: attemptId,
            expectedRevision: 4,
            offset: 0,
            limit: 12,
            source: 'prompt' as const
        }
        expect(await f.service.readResult(projectId, input)).toMatchObject({
            source: 'prompt',
            text: 'Pinned requi',
            nextOffset: 12,
            sourceTruncated: false
        })
        expect(f.findOneBy).toHaveBeenLastCalledWith(
            expect.objectContaining({
                id: invocationId,
                ownerId: 'owner',
                tenantId: 'tenant',
                organizationId: 'organization'
            })
        )
        f.invocation.revision = 5
        expect(await f.service.readResult(projectId, { ...input, expectedRevision: undefined })).toMatchObject({
            source: 'prompt',
            text: 'Pinned requi',
            invocationRevision: 5
        })
        expect(f.inspect).not.toHaveBeenCalled()
        f.findOneBy.mockResolvedValue(null)
        await expect(f.service.readResult(projectId, { ...input, expectedRevision: 5 })).rejects.toMatchObject({
            status: 404
        })
        f.assertCanRead.mockRejectedValueOnce(new Error('Revoked'))
        await expect(f.service.readResult(projectId, input)).rejects.toThrow('Revoked')
        expect(f.start).not.toHaveBeenCalled()
    })
    it('returns exact bounded text and requires a fresh revision for subsequent reads', async () => {
        const f = fixture()
        f.invocation.result.text = 'a'.repeat(16000)
        const input = { taskId, executionId: attemptId, expectedRevision: 4, offset: 6000, limit: 6000 }
        expect(await f.service.readResult(projectId, input)).toMatchObject({
            text: 'a'.repeat(6000),
            offset: 6000,
            nextOffset: 12000,
            totalCharacters: 16000
        })
        expect(await f.service.readResult(projectId, { ...input, offset: 12000 })).toMatchObject({
            text: 'a'.repeat(4000),
            nextOffset: null
        })
        f.invocation.revision = 5
        await expect(f.service.readResult(projectId, input)).rejects.toMatchObject({ status: 409 })
        await expect(f.service.readResult(projectId, input)).rejects.toThrow(
            'Do not increment or guess expectedRevision'
        )
        expect(f.inspect).not.toHaveBeenCalled()
        expect(f.start).not.toHaveBeenCalled()
    })
    it('does not expose another task, restricted result, or revoked project', async () => {
        const input = { taskId, executionId: attemptId, expectedRevision: 4, offset: 0, limit: 6000 }
        const f = fixture()
        await expect(f.service.readResult(projectId, { ...input, executionId: invocationId })).rejects.toMatchObject({
            status: 404
        })
        f.findOneBy.mockResolvedValue(null)
        await expect(f.service.readResult(projectId, input)).rejects.toMatchObject({ status: 404 })
        f.assertCanRead.mockRejectedValue(new Error('Denied'))
        await expect(f.service.readResult(projectId, input)).rejects.toThrow('Denied')
    })
})

it('loads only the selected execution for view details after project authorization', async () => {
    const f = fixture()
    await f.service.get(projectId, taskId, false, { executionId: attemptId })
    expect(f.repository.findOne).toHaveBeenCalledWith(expect.objectContaining({ relations: ['steps'] }))
    expect(f.repository.manager.find).toHaveBeenCalledWith(expect.anything(), {
        where: { id: attemptId, taskId, projectId, tenantId: 'tenant', organizationId: 'organization' },
        loadEagerRelations: false
    })
    expect(f.inspect).not.toHaveBeenCalled()
})

it('includes live CLI diagnostics in model-readable task observations', async () => {
    const f = fixture('running')
    const progress = {
        source: 'executor',
        observedAt: '2026-12-03T14:36:02Z',
        phase: 'cli_error',
        summary: 'Reconnecting... waiting for network'
    }
    f.inspect.mockResolvedValueOnce({ ...f.invocation, progress })
    expect((await f.service.get(projectId, taskId)).executions[0]).toMatchObject({
        invocationStatus: 'running',
        progress
    })
})

it.each([
    ['cancel', 'cancel'],
    ['request-check', 'retry-result-delivery']
] as const)('preserves the Workbench %s action through the shared authorized command', async (viewAction, action) => {
    const f = fixture('running')
    const receipt = { invocationId, action }
    f.execute.mockResolvedValueOnce(receipt)
    expect(await f.service.control(projectId, taskId, attemptId, viewAction)).toBe(receipt)
    expect(f.execute).toHaveBeenCalledWith(new ControlProjectTaskExecutionCommand(projectId, taskId, attemptId, action))
    expect(f.inspect).not.toHaveBeenCalled()
})

describe('project task read with a delegated Assistant audience', () => {
    afterEach(() => jest.restoreAllMocks())
    function audience(xpertId: string) {
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue({
            id: 'owner',
            tenantId: 'tenant',
            requestedOrganizationId: 'organization',
            principalType: 'client_secret',
            resourceScope: { kind: 'assistant', xpertId }
        })
    }

    it.each(['failed', 'running'])('reports only persisted %s state across assistants', async (status) => {
        audience('entry')
        const f = fixture(status)
        f.invocation.result.text = 'private report'
        f.inspect.mockRejectedValue(new Error('Forbidden'))
        const detail = await f.service.get(projectId, taskId)
        expect(projectTaskModelView(detail)).toMatchObject({
            executions: [
                {
                    id: attemptId,
                    invocationStatus: status,
                    executionSettled: status === 'failed',
                    observation: 'restricted'
                }
            ]
        })
        expect(JSON.stringify(detail)).not.toContain('private report')
        expect(detail.executions[0]).not.toHaveProperty('result')
        for (const source of ['prompt', 'result'] as const) {
            await expect(
                f.service.readResult(projectId, {
                    taskId,
                    executionId: attemptId,
                    expectedRevision: 4,
                    offset: 0,
                    limit: 6000,
                    ...(source === 'prompt' ? { source } : {})
                })
            ).rejects.toMatchObject({ status: 404 })
        }
        expect(f.inspect).not.toHaveBeenCalled()
    })

    it('skips settled refresh but propagates live authorization failures for the same assistant', async () => {
        audience('worker')
        const f = fixture('failed')
        await f.service.get(projectId, taskId)
        expect(f.inspect).not.toHaveBeenCalled()
        f.invocation.status = 'running'
        f.inspect.mockRejectedValue(new Error('live authorization denied'))
        await expect(f.service.get(projectId, taskId)).rejects.toThrow('live authorization denied')
    })

    it('checks stored ownership before projecting a cross-assistant summary', async () => {
        audience('entry')
        const f = fixture('failed')
        f.invocation.scope.userId = 'other'
        await expect(f.service.get(projectId, taskId)).rejects.toThrow()
        expect(f.inspect).not.toHaveBeenCalled()
    })
})

import { randomUUID } from 'node:crypto'
import { CommandBus } from '@nestjs/cqrs'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { AgentInvocationFactoryService } from '../../../agent-invocation/invocation-factory.service'
import { AgentInvocationEntity } from '../../../agent-invocation/invocation.entity'
import { RequestRuntimeResultCheckCommand } from '../../../handoff/runtime-messaging/runtime-result-check.handler'
import { XpertProjectTaskExecution } from '../../entities/project-task-execution.entity'
import { ProjectTaskRuntimeContextService } from '../../runtime/project-task-runtime-context.service'
import { XpertProjectAccessService } from '../../services/project-access.service'
import { ControlProjectTaskExecutionCommand } from '../control-project-task-execution.command'
import { ResolveProjectTaskExecutionCommand } from '../resolve-project-task-execution.command'
import { ControlProjectTaskExecutionHandler } from './control-project-task-execution.handler'

async function fixture() {
    const projectId = randomUUID(),
        taskId = randomUUID(),
        executionId = randomUUID(),
        invocationId = randomUUID()
    const actor = { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() }
    const scope = { ...actor, projectId }
    const target = { projectId, taskId, taskExecutionId: executionId, invocationId }
    const assertCanEdit = jest.fn()
    const execute = jest.fn(async (command: object) =>
        command instanceof ResolveProjectTaskExecutionCommand ? target : undefined
    )
    const findOneBy = jest.fn().mockResolvedValue({ id: invocationId, invocation: { scope } })
    const cancel = jest.fn().mockResolvedValue({ id: invocationId, status: 'cancelling' })
    const createCapturedApi = jest.fn().mockReturnValue({ cancel })
    const module = await Test.createTestingModule({
        providers: [
            ControlProjectTaskExecutionHandler,
            { provide: getRepositoryToken(XpertProjectTaskExecution), useValue: { manager: { findOneBy } } },
            { provide: XpertProjectAccessService, useValue: { assertCanEdit } },
            { provide: ProjectTaskRuntimeContextService, useValue: { actor: () => actor } },
            { provide: AgentInvocationFactoryService, useValue: { createCapturedApi } },
            { provide: CommandBus, useValue: { execute } }
        ]
    }).compile()
    const handler = module.get(ControlProjectTaskExecutionHandler)
    await module.close()
    return {
        handler,
        projectId,
        taskId,
        executionId,
        invocationId,
        actor,
        scope,
        target,
        assertCanEdit,
        execute,
        findOneBy,
        cancel,
        createCapturedApi,
        run: (action: ControlProjectTaskExecutionCommand['action'] = 'cancel') =>
            handler.execute(new ControlProjectTaskExecutionCommand(projectId, taskId, executionId, action))
    }
}

it('controls only the edit-authorized, resolved owned execution without polling history', async () => {
    const f = await fixture()
    expect(await f.run()).toEqual({
        action: 'cancel',
        invocationId: f.invocationId,
        status: 'cancelling',
        controlEvidence: undefined
    })
    expect(f.assertCanEdit).toHaveBeenCalledWith(f.projectId)
    expect(f.execute).toHaveBeenCalledWith(
        new ResolveProjectTaskExecutionCommand(
            { projectId: f.projectId, actor: f.actor },
            { kind: 'task_execution', taskExecutionId: f.executionId }
        )
    )
    expect(f.findOneBy).toHaveBeenCalledWith(AgentInvocationEntity, {
        id: f.invocationId,
        tenantId: f.actor.tenantId,
        organizationId: f.actor.organizationId,
        ownerId: f.actor.userId
    })
    expect(f.createCapturedApi).toHaveBeenCalledWith(f.scope)
    expect(f.cancel).toHaveBeenCalledWith(f.invocationId)
    expect(f.execute).toHaveBeenCalledTimes(1)
})

it('returns confirmed control evidence unchanged', async () => {
    const f = await fixture()
    const evidence = { state: 'settled', outcome: 'cancelled' }
    f.cancel.mockResolvedValueOnce({ id: f.invocationId, status: 'cancelled', controlEvidence: evidence })
    expect(await f.run()).toMatchObject({ status: 'cancelled', controlEvidence: evidence })
})

it('does not resolve or control after project edit denial', async () => {
    const f = await fixture()
    f.assertCanEdit.mockRejectedValueOnce(new Error('Forbidden'))
    await expect(f.run()).rejects.toThrow('Forbidden')
    expect(f.execute).not.toHaveBeenCalled()
    expect(f.cancel).not.toHaveBeenCalled()
})

it('rejects invalid input before execution resolution', async () => {
    const f = await fixture()
    await expect(
        f.handler.execute(new ControlProjectTaskExecutionCommand(f.projectId, f.taskId, 'invalid', 'cancel'))
    ).rejects.toThrow()
    expect(f.execute).not.toHaveBeenCalled()
})

it('cannot control an execution belonging to another task', async () => {
    const f = await fixture()
    f.target.taskId = randomUUID()
    await expect(f.run()).rejects.toThrow()
    expect(f.findOneBy).not.toHaveBeenCalled()
    expect(f.cancel).not.toHaveBeenCalled()
})

it('preserves the execution resolver authorization boundary', async () => {
    const f = await fixture()
    f.execute.mockRejectedValueOnce(new Error('Execution unavailable'))
    await expect(f.run()).rejects.toThrow('Execution unavailable')
    expect(f.cancel).not.toHaveBeenCalled()
})

it('requires an owned invocation for either control action', async () => {
    const f = await fixture()
    f.findOneBy.mockResolvedValue(null)
    await expect(f.run()).rejects.toThrow()
    await expect(f.run('retry-result-delivery')).rejects.toThrow()
    expect(f.cancel).not.toHaveBeenCalled()
    expect(f.execute.mock.calls.every(([command]) => command instanceof ResolveProjectTaskExecutionCommand)).toBe(true)
})

it('retries result delivery through its existing barrier without stopping or relaunching the executor', async () => {
    const f = await fixture()
    expect(await f.run('retry-result-delivery')).toEqual({
        action: 'retry-result-delivery',
        invocationId: f.invocationId,
        outcome: 'retry-requested'
    })
    expect(f.execute).toHaveBeenLastCalledWith(
        new RequestRuntimeResultCheckCommand(f.invocationId, {
            tenantId: f.actor.tenantId,
            organizationId: f.actor.organizationId,
            ownerId: f.actor.userId
        })
    )
    expect(f.createCapturedApi).not.toHaveBeenCalled()
    expect(f.execute).toHaveBeenCalledTimes(2)
})

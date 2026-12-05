jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
jest.mock('@langchain/core/callbacks/dispatch', () => ({ dispatchCustomEvent: jest.fn() }))
import { dispatchCustomEvent } from '@langchain/core/callbacks/dispatch'
import type { StructuredToolInterface } from '@langchain/core/tools'
import { ConflictException, ForbiddenException } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { createResourceCardContent, type ConversationResourceCard } from '@xpert-ai/contracts'
import i18next from 'i18next'
import { randomUUID } from 'node:crypto'
import en from '../../../../i18n/en.json'
import { CollectProjectPipelineTaskCommand } from '../../../commands/index'
import {
    DecideProjectTaskReferenceCommand,
    GetProjectRuntimeTaskCommand
} from '../../../runtime/project-task-dispatch.command'
import { createProjectRuntimeTools } from './runtime'

function fixture() {
    const context = {
        projectId: randomUUID(),
        conversationId: randomUUID(),
        executionId: randomUUID(),
        callerType: 'project_agent' as const,
        agentKey: 'general_agent'
    }
    const taskId = randomUUID()
    const decision = { taskId, outcome: 'accept', requestId: randomUUID(), taskRevision: 4 }
    const task = { id: taskId, status: 'done', revision: 4, executions: [] }
    const file = { viewKey: 'example.delivery', targetId: taskId, fileKey: 'output.mp4' }
    const card: ConversationResourceCard = {
        resource: { namespace: 'example', type: 'delivery', id: taskId },
        title: 'Video',
        open: { target: 'workbench.file', ...file },
        content: [{ kind: 'file-list', files: [{ id: 'output.mp4', title: 'Video', file }] }]
    }
    const collect = jest.fn().mockResolvedValue({ collected: true, cards: [card] })
    const decide = jest.fn().mockResolvedValue(decision)
    const execute = jest.fn(async (command: object) => {
        if (command instanceof DecideProjectTaskReferenceCommand) return decide()
        if (command instanceof GetProjectRuntimeTaskCommand) return task
        if (command instanceof CollectProjectPipelineTaskCommand) return collect()
        throw new Error('Unexpected command')
    })
    const commands = Object.assign(Object.create(CommandBus.prototype) as CommandBus, { execute })
    const permission = jest.fn()
    const tools: StructuredToolInterface[] = createProjectRuntimeTools(context, commands, permission)
    const tool = (name: string) => {
        const value = tools.find((item) => item.name === name)
        if (!value) throw new Error(`Tool missing: ${name}`)
        return value
    }
    const config = { configurable: { thread_id: 'thread', tool_call_id: 'decision-call' } }
    const accept = () =>
        tool('project_decide_task').invoke(
            {
                decisionRef: `pd1/${taskId}/${randomUUID()}/${'a'.repeat(64)}`,
                outcome: decision.outcome,
                rationale: 'Reviewed the delivered files'
            },
            config
        )
    const get = () => tool('project_get_task').invoke({ taskId }, config)
    return { context, taskId, task, decision, card, collect, decide, execute, permission, config, accept, get }
}

beforeAll(async () => {
    await i18next.init({ lng: 'en', resources: { en: { 'server-ai': en } } })
})
beforeEach(() => jest.mocked(dispatchCustomEvent).mockReset())

describe('Pipeline result presentation through existing Project task tools', () => {
    it('reads outputs only after acceptance and emits the file card in the same conversation', async () => {
        const f = fixture()
        await expect(f.accept()).resolves.toEqual({
            ...f.decision,
            pipeline: { collected: true, delivery: 'emitted' }
        })
        expect(f.permission).toHaveBeenCalledWith('edit')
        expect(f.execute.mock.calls.map(([command]) => command)).toEqual([
            expect.any(DecideProjectTaskReferenceCommand),
            new CollectProjectPipelineTaskCommand(f.context.projectId, f.context.conversationId, f.taskId)
        ])
        expect(dispatchCustomEvent).toHaveBeenCalledTimes(1)
        expect(dispatchCustomEvent).toHaveBeenCalledWith(
            expect.any(String),
            createResourceCardContent(f.card),
            expect.objectContaining({ configurable: expect.objectContaining(f.config.configurable) })
        )
    })

    it('does not read or present outputs after rework', async () => {
        const f = fixture()
        f.decision.outcome = 'rework'
        await expect(f.accept()).resolves.toEqual(f.decision)
        expect(f.collect).not.toHaveBeenCalled()
        expect(dispatchCustomEvent).not.toHaveBeenCalled()
    })

    it('leaves ordinary task acceptance and reads unchanged', async () => {
        const f = fixture()
        f.collect.mockResolvedValue(null)
        await expect(f.accept()).resolves.toEqual(f.decision)
        await expect(f.get()).resolves.toEqual(f.task)
        expect(dispatchCustomEvent).not.toHaveBeenCalled()
    })

    it('does not imply available outputs when the adapter has no acceptance evidence yet', async () => {
        const f = fixture()
        f.collect.mockResolvedValue({ collected: false, cards: [] })
        await expect(f.accept()).resolves.toMatchObject({
            ...f.decision,
            pipeline: { collected: false, delivery: 'not-applicable' }
        })
        expect(dispatchCustomEvent).not.toHaveBeenCalled()
    })

    it('does not read outputs or report acceptance after a failed decision command', async () => {
        const f = fixture(),
            error = new ConflictException('Candidate changed')
        f.decide.mockRejectedValue(error)
        await expect(f.accept()).rejects.toBe(error)
        expect(f.collect).not.toHaveBeenCalled()
        expect(dispatchCustomEvent).not.toHaveBeenCalled()
    })

    it('preserves the committed decision and original output validation diagnostic', async () => {
        const f = fixture()
        const finding = { code: 'FILE_HASH_MISMATCH', message: 'File changed', file: 'output.mp4' }
        f.collect.mockRejectedValue(new ConflictException(finding))
        await expect(f.accept()).resolves.toMatchObject({
            ...f.decision,
            pipeline: { status: 'unavailable', taskAcceptancePreserved: true, error: finding }
        })
        expect(f.decide).toHaveBeenCalledTimes(1)
        expect(dispatchCustomEvent).not.toHaveBeenCalled()
    })

    it('recovers a failed card stream by reading the completed task without repeating acceptance or execution', async () => {
        const f = fixture()
        jest.mocked(dispatchCustomEvent).mockRejectedValueOnce(new Error('Card stream disconnected'))
        await expect(f.accept()).resolves.toMatchObject({
            ...f.decision,
            pipeline: {
                status: 'unavailable',
                taskAcceptancePreserved: true,
                error: { message: 'Card stream disconnected' }
            }
        })
        await expect(f.get()).resolves.toEqual({
            ...f.task,
            pipeline: { collected: true, delivery: 'emitted' }
        })
        expect(f.execute.mock.calls.map(([command]) => command)).toEqual([
            expect.any(DecideProjectTaskReferenceCommand),
            expect.any(CollectProjectPipelineTaskCommand),
            expect.any(GetProjectRuntimeTaskCommand),
            expect.any(CollectProjectPipelineTaskCommand)
        ])
        expect(f.decide).toHaveBeenCalledTimes(1)
        // Stable card identity lets the existing message renderer replace partial presentation.
        expect(jest.mocked(dispatchCustomEvent).mock.calls.map((call) => call[1])).toEqual([
            createResourceCardContent(f.card),
            createResourceCardContent(f.card)
        ])
    })

    it('does not read pipeline outputs for an unfinished task', async () => {
        const f = fixture()
        f.task.status = 'review'
        await expect(f.get()).resolves.toEqual(f.task)
        expect(f.collect).not.toHaveBeenCalled()
        expect(dispatchCustomEvent).not.toHaveBeenCalled()
    })

    it.each(['accept', 'get'] as const)('checks permissions before %s', async (operation) => {
        const f = fixture(),
            denied = new ForbiddenException()
        f.permission.mockRejectedValue(denied)
        await expect(f[operation]()).rejects.toBe(denied)
        expect(f.execute).not.toHaveBeenCalled()
        expect(dispatchCustomEvent).not.toHaveBeenCalled()
    })

    it('localizes the fallback without hiding the preserved decision or retry route', async () => {
        const f = fixture()
        f.collect.mockRejectedValue(undefined)
        await expect(f.accept()).resolves.toMatchObject({
            ...f.decision,
            pipeline: {
                taskAcceptancePreserved: true,
                error: { code: 'PIPELINE_RESULT_UNAVAILABLE', message: en.Error.ProjectPipelineResultUnavailable },
                recovery: en.Error.ProjectPipelineResultRecovery
            }
        })
    })
})

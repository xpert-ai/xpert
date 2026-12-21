jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
jest.mock('@langchain/core/callbacks/dispatch', () => ({ dispatchCustomEvent: jest.fn() }))
import type { StructuredToolInterface } from '@langchain/core/tools'
import { WorkflowNodeTypeEnum } from '@xpert-ai/contracts'
import { PROJECT_TASKS_MIDDLEWARE } from '../constants'
import { dispatchCustomEvent } from '@langchain/core/callbacks/dispatch'
import { ForbiddenException } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import { createPipelineResultTools } from './pipeline-results'

function fixture() {
    const projectId = randomUUID()
    const instanceId = randomUUID()
    const key = randomUUID() + ':delivery'
    const permission = jest.fn().mockResolvedValue(undefined)
    const file = { viewKey: 'example.delivery', targetId: instanceId, fileKey: 'result.tgz' }
    const card = {
        resource: { namespace: 'example', type: 'delivery', id: instanceId },
        title: 'Result',
        open: { target: 'workbench.file', ...file },
        content: [{ kind: 'file-list', files: [{ id: 'result.tgz', title: 'Result', file }] }]
    }
    const execute = jest.fn().mockResolvedValue({ cards: [card], outputs: [{ key }], presentationUnavailable: [] })
    const [, present]: StructuredToolInterface[] = createPipelineResultTools(
        {
            tenantId: randomUUID(),
            organizationId: randomUUID(),
            userId: randomUUID(),
            projectId,
            conversationId: randomUUID(),
            executionId: randomUUID(),
            callerType: 'project_agent',
            agentKey: 'general_agent',
            threadId: 'project-thread',
            node: {
                id: 'tasks',
                type: WorkflowNodeTypeEnum.MIDDLEWARE,
                provider: PROJECT_TASKS_MIDDLEWARE,
                key: 'tasks',
                title: 'Tasks'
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
        },
        { execute },
        permission
    )
    return { execute, permission, invoke: () => present.invoke({ instanceId, outputKeys: [key] }) }
}

describe('Pipeline presentation receipt', () => {
    beforeEach(() => jest.clearAllMocks())

    it('reports an inline card already emitted without requesting another call', async () => {
        const { invoke } = fixture()
        await expect(invoke()).resolves.toMatchObject({
            emitted: 1,
            presentation: expect.stringContaining('already been sent to this reply'),
            businessStateChanged: false,
            unavailable: []
        })
        expect(dispatchCustomEvent).toHaveBeenCalledTimes(1)
    })

    it('does not claim success when the renderer is unavailable', async () => {
        const { execute, invoke } = fixture()
        execute.mockResolvedValueOnce({ cards: [], outputs: [], presentationUnavailable: ['missing'] })
        await expect(invoke()).resolves.toMatchObject({
            emitted: 0,
            presentation: expect.stringContaining('No card was sent'),
            unavailable: ['missing']
        })
        expect(dispatchCustomEvent).not.toHaveBeenCalled()
    })

    it('preserves the original error when dispatch cannot be confirmed', async () => {
        jest.mocked(dispatchCustomEvent).mockRejectedValueOnce(new Error('dispatch failed'))
        await expect(fixture().invoke()).resolves.toEqual({
            available: false,
            applied: false,
            code: 'PIPELINE_RESULT_UNAVAILABLE',
            cause: 'dispatch failed'
        })
    })

    it('requires project access before loading results', async () => {
        const { permission, invoke, execute } = fixture()
        permission.mockRejectedValueOnce(new ForbiddenException())
        await expect(invoke()).rejects.toBeInstanceOf(ForbiddenException)
        expect(execute).not.toHaveBeenCalled()
        expect(dispatchCustomEvent).not.toHaveBeenCalled()
    })
})

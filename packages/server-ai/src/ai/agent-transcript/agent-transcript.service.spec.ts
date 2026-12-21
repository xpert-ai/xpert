import { XpertAgentExecution } from '../../xpert-agent-execution/agent-execution.entity'
import { ForbiddenException, NotFoundException } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { Test } from '@nestjs/testing'
import { DataSource } from 'typeorm'
import { RunDisplaySnapshotStore } from '../../shared/stream/display-snapshot/display-snapshot.store'
import { ConversationAgentRunsService } from '../conversation-agent-runs.service'
import * as presentation from '../runtime-presentation'
import { AgentTranscriptService } from './agent-transcript.service'

describe('thread agent transcripts', () => {
    const context = {
        conversation: { id: 'conversation', tenantId: 'tenant', organizationId: 'organization' },
        threadId: 'thread'
    }
    const root = { id: 'root', isRoot: true, status: 'running' }
    const child = { id: 'child', invocationKind: 'sub_agent', parentId: root.id }
    const message = { id: 'reply', executionId: root.id, createdInThreadId: 'thread' }
    const request = { after: 0, limit: 100 }
    const edges = jest.fn()
    const find = jest.fn()
    const forMessages = jest.fn()
    const read = jest.fn()
    const execute = jest.fn()
    let service: AgentTranscriptService

    beforeAll(async () => {
        const module = await Test.createTestingModule({
            providers: [
                AgentTranscriptService,
                {
                    provide: DataSource,
                    useValue: {
                        getRepository: (entity: unknown) => ({ find: entity === XpertAgentExecution ? edges : find })
                    }
                },
                { provide: QueryBus, useValue: { execute } },
                { provide: ConversationAgentRunsService, useValue: { forMessages } },
                { provide: RunDisplaySnapshotStore, useValue: { read } }
            ]
        }).compile()
        service = module.get(AgentTranscriptService)
    })

    beforeEach(() => {
        jest.resetAllMocks()
        jest.spyOn(presentation, 'usesRuntimePresentation').mockReturnValue(false)
        edges.mockResolvedValue([root, child])
        find.mockResolvedValue([message])
        forMessages.mockResolvedValue(new Map([[message.id, [root, child]]]))
    })

    afterEach(() => jest.restoreAllMocks())

    it('does not expand a root, a different thread or an unknown id', async () => {
        await expect(service.read(context, 'root', request)).rejects.toThrow(NotFoundException)
        await expect(service.read(context, 'unknown', request)).rejects.toThrow(NotFoundException)
        expect(find).not.toHaveBeenCalled()
        expect(edges.mock.calls[0][0].where).toMatchObject({
            threadId: 'thread',
            tenantId: 'tenant',
            organizationId: 'organization'
        })
        forMessages.mockResolvedValueOnce(new Map())
        await expect(service.read(context, child.id, request)).rejects.toThrow(NotFoundException)
        expect(find.mock.calls[0][0].where).toMatchObject({
            tenantId: 'tenant',
            organizationId: 'organization',
            conversationId: 'conversation',
            role: 'ai',
            historicalAgentRuns: expect.anything(),
            messageEnvelope: expect.anything()
        })
        expect(forMessages).toHaveBeenCalledWith([message], ['thread'], true, true)
        expect(read).not.toHaveBeenCalled()
        expect(execute).not.toHaveBeenCalled()
    })

    it('resolves the same public title and actual dispatch in listing and detail', async () => {
        const task = { ...child, taskTitle: 'Bond', sourceToolCallId: 'issue' }
        const second = {
            ...message,
            id: 'second',
            content: [{ type: 'component', id: 'issue', data: { category: 'Tool', status: 'success' } }]
        }
        find.mockResolvedValue([message, second])
        forMessages.mockResolvedValue(
            new Map([
                [message.id, [root, task]],
                [second.id, [root, task]]
            ])
        )
        const location = { taskTitle: 'Bond', rootRunId: child.id, anchorMessageId: 'second' }
        expect((await service.list(context, request)).items[0]).toMatchObject(location)
        expect((await service.read(context, child.id, request)).run).toMatchObject(location)
    })

    it('uses only visible child text for both the live preview and the transcript', async () => {
        jest.spyOn(presentation, 'usesRuntimePresentation').mockReturnValue(true)
        const part = { type: 'text', executionId: child.id, text: 'visible', transcriptSeq: 10, transcriptFirstSeq: 2 }
        read.mockResolvedValue({
            messages: [
                {
                    ...message,
                    content: [
                        { ...part, executionId: root.id, text: 'parent' },
                        { ...part, diagnostic: 'private' },
                        { ...part, type: 'reasoning', text: 'private' }
                    ]
                }
            ]
        })
        const preview = await service.list(context, request)
        expect(preview.items[0]).toMatchObject({
            id: child.id,
            transcriptVersion: 10,
            lastActivity: { preview: 'visible' }
        })
        const result = await service.read(context, child.id, request)
        expect(result.items).toHaveLength(1)
        expect(result.items[0]).toMatchObject({ seq: 10, firstSeq: 2, content: [{ text: 'visible' }] })
        expect(JSON.stringify(result)).not.toMatch(/private|parent"/)
        expect((await service.read(context, child.id, { ...request, after: 10 })).items).toEqual([])
    })

    it('honors the page limit when the first item is task input, and checks worker access each time', async () => {
        const worker = {
            ...child,
            worker: { returnMode: 'async', context: 'task' },
            inputs: { input: 'task', secret: 'private' }
        }
        forMessages.mockResolvedValue(new Map([[message.id, [root, worker]]]))
        execute.mockResolvedValue({
            items: [{ kind: 'message', text: 'done', seq: 1, firstSeq: 1, id: 'out' }],
            nextCursor: 1,
            hasMore: false,
            notification: 'received'
        })
        const first = await service.read(context, child.id, { after: 0, limit: 1 })
        expect(first).toMatchObject({
            items: [{ role: 'user', content: [{ text: 'task' }] }],
            nextCursor: 1,
            hasMore: true
        })
        expect(first.run).not.toHaveProperty('inputs')
        const second = await service.read(context, child.id, { after: first.nextCursor, limit: 1 })
        expect(second).toMatchObject({
            items: [{ role: 'assistant', content: [{ text: 'done' }] }],
            nextCursor: 2,
            hasMore: false
        })
        execute.mockResolvedValueOnce(undefined)
        await expect(service.read(context, child.id, request)).rejects.toThrow(ForbiddenException)
    })

    it('reads a long conversation once, then isolates changed roots and drops invisible copies', async () => {
        const cache = new Map()
        const stamp = new Date('2026-12-21T00:00:00Z')
        const history = Array.from({ length: 300 }, (_, i) => ({
            id: 'reply' + i,
            executionId: 'root' + i,
            updatedAt: stamp,
            createdInThreadId: 'thread',
            content: [{ type: 'text', text: 'visible ' + i, executionId: 'child' + i, transcriptSeq: 2 }]
        }))
        const all = history.flatMap((m, i) => [
            { ...root, id: m.executionId, status: 'success', updatedAt: stamp },
            {
                ...child,
                id: 'child' + i,
                taskTitle: 'Part ' + i,
                parentId: m.executionId,
                status: 'success',
                updatedAt: stamp,
                inputs: 'private'
            }
        ])
        edges.mockResolvedValue(all)
        find.mockResolvedValue(history)
        forMessages.mockImplementation(
            async (messages) =>
                new Map(
                    messages.map((m) => {
                        const i = history.indexOf(m)
                        return [m.id, [all[i * 2], all[i * 2 + 1]]]
                    })
                )
        )
        const initial = await service.discover(context, cache)
        expect(initial).toHaveLength(300)
        expect(initial[0]).toMatchObject({ taskTitle: 'Part 0', rootRunId: 'child0', anchorMessageId: history[0].id })
        expect(initial[0].lastActivity.preview).toBe('visible 0')
        expect(JSON.stringify(initial)).not.toContain('private')
        expect(await service.discover(context, cache)).toEqual(initial)
        expect(forMessages).toHaveBeenCalledTimes(1)
        expect(find).toHaveBeenCalledTimes(4)
        history[15].updatedAt = new Date(stamp.getTime() + 50)
        history[15].content[0].text = 'changed'
        find.mockResolvedValueOnce(history).mockResolvedValueOnce([history[15]]).mockResolvedValueOnce([history[15]])
        const next = await service.discover(context, cache)
        expect(next[15].lastActivity.preview).toBe('changed')
        expect(forMessages).toHaveBeenLastCalledWith([history[15]], ['thread'], true, false)
        find.mockResolvedValue([])
        expect(await service.discover(context, cache)).toEqual([])
        expect(cache.size).toBe(0)
    })

    it('batches ten async runs without fetching root content and refreshes delivery after completion', async () => {
        const children = Array.from({ length: 10 }, (_, i) => ({
            ...child,
            id: 'worker' + i,
            worker: { returnMode: 'async', context: 'task' },
            status: 'success'
        }))
        const completed = { ...root, status: 'success' }
        const cache = new Map()
        edges.mockResolvedValue([completed, ...children])
        find.mockResolvedValue([{ ...message, updatedAt: new Date() }])
        forMessages.mockResolvedValue(new Map([[message.id, [completed, ...children]]]))
        const workerBatch = (notification: string) =>
            new Map(
                children.map(({ id }) => [
                    id,
                    {
                        notification,
                        transcriptVersion: 13,
                        continuationExecutionId: notification === 'received' ? id + '-reply' : undefined
                    }
                ])
            )
        execute.mockResolvedValueOnce(workerBatch('pending')).mockResolvedValueOnce(workerBatch('received'))
        expect((await service.discover(context, cache)).every((item) => item.worker.notification === 'pending')).toBe(
            true
        )
        const updated = await service.discover(context, cache)
        expect(updated).toHaveLength(10)
        expect(updated.every((item) => item.rootRunId === item.id && item.anchorMessageId === message.id)).toBe(true)
        expect(updated.every((item) => item.worker.continuationExecutionId === item.id + '-reply')).toBe(true)
        expect(updated.every((item) => item.worker.notification === 'received')).toBe(true)
        expect(execute).toHaveBeenCalledTimes(2)
        expect(execute.mock.calls[0][0].ids).toHaveLength(10)
        expect(find.mock.calls.some(([opts]) => opts.select.includes('content'))).toBe(false)
    })
})

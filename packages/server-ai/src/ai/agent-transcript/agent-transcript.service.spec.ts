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
    const find = jest.fn()
    const forMessages = jest.fn()
    const read = jest.fn()
    const execute = jest.fn()
    let service: AgentTranscriptService

    beforeAll(async () => {
        const module = await Test.createTestingModule({
            providers: [
                AgentTranscriptService,
                { provide: DataSource, useValue: { getRepository: () => ({ find }) } },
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
        find.mockResolvedValue([message])
        forMessages.mockResolvedValue(new Map([[message.id, [root, child]]]))
    })

    afterEach(() => jest.restoreAllMocks())

    it('does not expand a root, a different thread or an unknown id', async () => {
        await expect(service.read(context, 'root', request)).rejects.toThrow(NotFoundException)
        await expect(service.read(context, 'unknown', request)).rejects.toThrow(NotFoundException)
        expect(find.mock.calls[0][0].where).toMatchObject({
            tenantId: 'tenant',
            organizationId: 'organization',
            conversationId: 'conversation',
            role: 'ai',
            historicalAgentRuns: expect.anything(),
            messageEnvelope: expect.anything()
        })
        expect(forMessages).toHaveBeenCalledWith([message], ['thread'], true)
        expect(read).not.toHaveBeenCalled()
        expect(execute).not.toHaveBeenCalled()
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
})

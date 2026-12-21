import { ForbiddenException, NotFoundException } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { DataSource } from 'typeorm'
import { IChatConversation } from '@xpert-ai/contracts'
import { XpertAgent } from '../../xpert-agent/xpert-agent.entity'
import { ChatMessage } from '../../chat-message/chat-message.entity'
import { RunDisplaySnapshotStore } from '../../shared/stream/display-snapshot/display-snapshot.store'
import { BackgroundTaskService, jobTranscript } from './background-task.service'

const id = '161fc031-b393-4b83-b908-0071063af2b2'
const conversation = {
    id: '2f5e47c5-44be-46f1-9f1d-44108e41e424',
    xpertId: '451998af-5bbb-47fc-b53a-473e29927133',
    tenantId: 'tenant',
    organizationId: 'org',
    threadId: 'source',
    projectId: 'project'
} as IChatConversation
const source = { conversation, threadId: 'source' }
const link = {
    conversationId: conversation.id,
    assistantId: conversation.xpertId,
    threadId: 'source',
    executionId: '9b53e971-53ef-41df-adbb-e405d4e34b5b',
    title: '施工配图',
    attempt: 2
}
const job = {
    id,
    xpertId: conversation.xpertId,
    projectId: conversation.projectId,
    conversationId: 'target',
    threadId: 'job-thread',
    status: 'success',
    origin: link,
    createdAt: new Date(),
    updatedAt: new Date()
}
const query = { after: 0, limit: 100, background: 'true' as const }
const ref = { ...query, targetConversationId: 'target', targetThreadId: 'job-thread' }
function fixture() {
    const rows = jest.fn().mockResolvedValue([job])
    const qb = {
        innerJoin: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        getRawMany: rows
    }
    const messages = jest.fn().mockImplementation(({ where }) =>
        where.conversationId === 'target'
            ? [
                  { id: 'reply', content: 'done' },
                  { id: 'foreign', createdInThreadId: 'other', content: 'wrong branch' }
              ]
            : [{ id: 'anchor', executionId: 'root', createdInThreadId: source.threadId }]
    )
    const execution = {
        createQueryBuilder: () => qb,
        find: jest.fn().mockResolvedValue([{ id: link.executionId, parentId: 'root' }, { id: 'root' }])
    }
    const agents = jest.fn().mockResolvedValue([])
    const db = {
        getRepository: (entity) =>
            entity === ChatMessage ? { find: messages } : entity === XpertAgent ? { find: agents } : execution
    } as unknown as DataSource
    const execute = jest.fn().mockResolvedValue({
        id: 'target',
        threadId: 'job-thread',
        createdById: 'user',
        xpertId: conversation.xpertId,
        projectId: conversation.projectId,
        purpose: 'private'
    })
    const read = jest.fn()
    const service = new BackgroundTaskService(
        db,
        { execute } as unknown as QueryBus,
        { read } as unknown as RunDisplaySnapshotStore
    )
    return { service, rows, execute, read, messages, qb, agents }
}
describe('independent task navigation', () => {
    beforeEach(() => {
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
    })
    afterEach(() => jest.restoreAllMocks())
    it('anchors a nested launcher to the authorized primary message, preserving attempt identity', async () => {
        const { service, rows, qb } = fixture()
        rows.mockResolvedValue([
            { ...job, verdict: 'accepted' },
            { ...job, id: 'other', origin: { ...link, threadId: 'fork' } }
        ])
        expect(await service.discover(source)).toEqual([
            expect.objectContaining({
                id,
                attempt: 2,
                title: '施工配图',
                anchorMessageId: 'anchor',
                businessOutcome: { status: 'accepted' }
            })
        ])
        expect(qb.where).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant', organizationId: 'org' }))
        expect(qb.andWhere).toHaveBeenCalledWith(expect.stringContaining('dest.createdById'), { actor: 'user' })
    })
    it('uses the same public executor avatar in discovery and detail without changing the task title', async () => {
        const { service, rows, agents } = fixture()
        const avatar = { url: '/avatars/illustrator.webp', background: '#fff' }
        rows.mockResolvedValue([{ ...job, executorId: 'agent' }])
        agents.mockResolvedValue([{ id: 'agent', avatar: { ...avatar, privateField: 'hidden' } }])
        const [summary] = await service.discover(source)
        expect(summary.title).toBe(link.title)
        expect(summary.avatar).toEqual(avatar)
        expect((await service.read(source, id, ref)).run.avatar).toEqual(avatar)
        agents.mockResolvedValue([{ id: 'agent', avatar: { emoji: { id: 'smile' } } }])
        expect((await service.discover(source))[0].avatar?.emoji?.unified).toBeTruthy()
    })
    it('retains historical tasks when the executor or its avatar is unavailable', async () => {
        const { service, rows, agents } = fixture()
        for (const executorAvatar of [null, {}, { url: 42 }]) {
            rows.mockResolvedValue([{ ...job, executorId: 'agent', origin: undefined }])
            agents.mockResolvedValue([{ id: 'agent', avatar: executorAvatar }])
            expect((await service.read(source, id, ref)).run).not.toHaveProperty('avatar')
        }
    })
    it('batches private jobs by project and Assistant, rechecks grants on every poll and detail', async () => {
        const { service, rows, agents, execute } = fixture()
        const jobs = Array.from({ length: 1000 }, (_, i) => ({
            ...job,
            id: i ? String(i) : id,
            executorId: 'agent',
            origin: { ...link, attempt: i + 1 }
        }))
        rows.mockResolvedValue([
            ...jobs,
            { ...job, id: 'denied', projectId: 'another' },
            { ...job, id: 'other', xpertId: 'other' }
        ])
        const allowed = {
            id: 'target',
            threadId: job.threadId,
            createdById: 'user',
            purpose: 'private',
            xpertId: job.xpertId,
            projectId: job.projectId
        }
        execute.mockResolvedValueOnce(allowed).mockRejectedValue(new ForbiddenException())
        agents.mockResolvedValue([{ id: 'agent', avatar: { url: '/image' } }])
        const result = await service.discover(source)
        expect(result).toHaveLength(1000)
        expect(result[999]).toMatchObject({ id: '999', attempt: 1000, avatar: { url: '/image' } })
        expect(execute).toHaveBeenCalledTimes(3)
        expect(agents).toHaveBeenCalledTimes(1)
        expect(await service.discover(source)).toEqual([])
        rows.mockResolvedValue([job])
        await expect(service.read(source, id, ref)).rejects.toThrow(NotFoundException)
        expect(execute).toHaveBeenCalledTimes(7)
        expect(agents).toHaveBeenCalledTimes(1)
    })
    it('never treats a task from an inaccessible branch as an unbound legacy task', async () => {
        const { service, rows } = fixture()
        rows.mockResolvedValue([{ ...job, origin: { ...link, threadId: 'fork' } }])
        await expect(service.read(source, id, ref)).rejects.toThrow(NotFoundException)
    })
    it('ignores invalid source links, hidden anchors and other assistants', async () => {
        const { service, rows, messages } = fixture()
        rows.mockResolvedValueOnce([
            { ...job, origin: undefined },
            { ...job, origin: { ...link, assistantId: id } },
            { ...job, origin: { ...link, conversationId: id } }
        ])
        expect(await service.discover(source)).toEqual([])
        messages.mockResolvedValueOnce([])
        expect(await service.discover(source)).toEqual([])
    })
    it('rechecks the destination and never exposes unauthorized jobs or their content', async () => {
        const { service, execute, messages } = fixture()
        execute
            .mockRejectedValueOnce(new ForbiddenException())
            .mockResolvedValueOnce({ id: 'target', xpertId: conversation.xpertId, createdById: 'other' })
        expect(await service.discover(source)).toEqual([])
        await expect(service.read(source, id, ref)).rejects.toThrow(NotFoundException)
        expect(messages.mock.calls.every(([arg]) => arg.where.conversationId === conversation.id)).toBe(true)
    })
    it('allows an explicit same-project historical job only with the matching tuple and no invented source', async () => {
        const { service, rows } = fixture()
        rows.mockResolvedValue([{ ...job, origin: null, attempt: '3' }])
        expect(await service.discover(source)).toEqual([])
        for (const bad of [query, { ...ref, targetThreadId: 'bad' }, { ...ref, targetConversationId: 'bad' }])
            await expect(service.read(source, id, bad)).rejects.toThrow(NotFoundException)
        const result = await service.read(source, id, ref)
        expect(result.run.attempt).toBe(3)
        expect(result.run.anchorMessageId).toBeUndefined()
        expect(result.items.map((i) => i.content)).toEqual([[{ type: 'text', text: 'done' }]])
        rows.mockResolvedValue([{ ...job, origin: null, projectId: 'outside' }])
        await expect(service.read(source, id, ref)).rejects.toThrow(NotFoundException)
    })
    it('rejects shared destinations and never uses a group conversation as an origin', async () => {
        const { service, execute, rows } = fixture()
        expect(await service.discover({ ...source, conversation: { ...conversation, purpose: 'group' } })).toEqual([])
        expect(rows).not.toHaveBeenCalled()
        execute.mockResolvedValue({
            id: 'target',
            threadId: 'job-thread',
            createdById: 'user',
            xpertId: conversation.xpertId,
            purpose: 'group'
        })
        await expect(service.read(source, id, ref)).rejects.toThrow(NotFoundException)
    })
    it('refreshes the selected running snapshot and projects only this execution', async () => {
        const { service, rows, read } = fixture()
        rows.mockResolvedValue([{ ...job, status: 'running' }])
        read.mockResolvedValue({
            revision: 5,
            messages: [
                { id: 'progress', executionId: id, content: 'working' },
                { id: 'ignored', executionId: 'unrelated', content: 'hidden' }
            ]
        })
        const result = await service.read(source, id, query)
        expect(read).toHaveBeenCalledTimes(1)
        expect(result.run.transcriptVersion).toBe(job.updatedAt.getTime() + 5)
        expect(result.items.map((i) => i.content)).toEqual([[{ type: 'text', text: 'working' }]])
    })
    it('only projects public tool labels, status and text', () => {
        const tool = {
            type: 'component',
            id: 'tool',
            data: {
                category: 'Tool',
                toolPresentation: 'redacted',
                title: '图库检索',
                input: 'secret',
                output: 'secret'
            }
        }
        const result = jobTranscript(id, [
            {
                id: 'msg',
                content: [
                    tool,
                    { ...tool, data: { category: 'Tool' } },
                    { type: 'text', text: 'secret', executionId: 'other' },
                    { type: 'reasoning', text: 'secret' },
                    null
                ] as unknown as string
            }
        ])
        expect(result).toHaveLength(1)
        expect(JSON.stringify(result)).not.toContain('secret')
        expect(result[0].content[0]).toMatchObject({ data: { title: '图库检索' } })
    })
})

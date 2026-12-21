import { BackgroundTaskService } from './background-task.service'
import { ForbiddenException, INestApplication } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { Test } from '@nestjs/testing'
import { ApiKeyOrClientSecretAuthGuard, TransformInterceptor } from '@xpert-ai/server-core'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { AgentTranscriptController } from './agent-transcript.controller'
import { AgentTranscriptService } from './agent-transcript.service'
import { AssistantThreadScopeGuard } from '../assistant-thread-scope.guard'

describe('thread transcript read boundary', () => {
    let app: INestApplication
    let url: string
    const list = jest.fn().mockResolvedValue({ items: [] })
    const read = jest.fn().mockResolvedValue({ items: [] })
    const task = jest.fn().mockResolvedValue({ items: [] })
    const execute = jest.fn().mockResolvedValue({ id: 'conversation' })
    beforeAll(async () => {
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        const module = await Test.createTestingModule({
            controllers: [AgentTranscriptController],
            providers: [
                { provide: BackgroundTaskService, useValue: { read: task } },
                { provide: AgentTranscriptService, useValue: { read, list } },
                { provide: QueryBus, useValue: { execute } }
            ]
        })
            .overrideGuard(ApiKeyOrClientSecretAuthGuard)
            .useValue({ canActivate: () => true })
            .overrideGuard(AssistantThreadScopeGuard)
            .useValue({ canActivate: () => true })
            .overrideInterceptor(TransformInterceptor)
            .useValue({ intercept: (_context: unknown, next: { handle: () => unknown }) => next.handle() })
            .compile()
        app = module.createNestApplication()
        await app.listen(0, '127.0.0.1')
        url = (await app.getUrl()) + '/threads/thread'
    })
    afterAll(async () => {
        await app?.close()
        jest.restoreAllMocks()
    })
    it('validates the two filters independently and forwards only the authorized thread', async () => {
        expect((await fetch(url + '/agent-runs?invocationKind=sub_agent&limit=2')).status).toBe(200)
        expect(list).toHaveBeenCalledWith(
            { threadId: 'thread', conversation: { id: 'conversation' } },
            { after: 0, limit: 2, invocationKind: 'sub_agent' }
        )
        expect((await fetch(url + '/runs/child/transcript?after=222')).status).toBe(200)
        expect(read).toHaveBeenCalledWith({ threadId: 'thread', conversation: { id: 'conversation' } }, 'child', {
            after: 222,
            limit: 100
        })
    })
    it('requires the explicit job read mode and validates its target', async () => {
        const path = url + '/runs/job/transcript?'
        for (const query of [
            'background=false',
            'targetThreadId=other',
            'background=true&targetConversationId=invalid',
            'background=true&tenantId=t'
        ]) {
            expect((await fetch(path + query)).status).toBe(400)
        }
        expect(task).not.toHaveBeenCalled()
        expect((await fetch(path + 'background=true&targetThreadId=dest')).status).toBe(200)
        expect(task).toHaveBeenCalledWith({ conversation: { id: 'conversation' }, threadId: 'thread' }, 'job', {
            background: 'true',
            targetThreadId: 'dest',
            after: 0,
            limit: 100
        })
    })
    it.each(['after=-1', 'limit=0', 'limit=101', 'after=bad', 'invocationKind=sub_agent', 'tenantId=other'])(
        'rejects invalid cursor or scope %s',
        async (query) => {
            expect((await fetch(url + '/runs/child/transcript?' + query)).status).toBe(400)
        }
    )
    it('checks permission on every read before expanding execution ids', async () => {
        read.mockClear()
        execute.mockRejectedValueOnce(new ForbiddenException())
        expect((await fetch(url + '/runs/child/transcript')).status).toBe(403)
        expect(read).not.toHaveBeenCalled()
    })
})

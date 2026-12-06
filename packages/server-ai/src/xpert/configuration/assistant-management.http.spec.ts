jest.mock('../xpert.service', () => ({ XpertService: class XpertService {} }))
import { ForbiddenException, INestApplication } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { Test } from '@nestjs/testing'
import { XpertService } from '../xpert.service'
import { XpertRestoreArchivedCommand } from '../commands/restore-archived.command'
import { AssistantManagementController } from './assistant-management.controller'

describe('Assistant restoration HTTP boundary', () => {
    let app: INestApplication, origin: string
    const id = '11111111-1111-4111-8111-111111111111'
    const commands = { execute: jest.fn() }
    beforeAll(async () => {
        app = (
            await Test.createTestingModule({
                controllers: [AssistantManagementController],
                providers: [
                    { provide: XpertService, useValue: {} },
                    { provide: CommandBus, useValue: commands }
                ]
            }).compile()
        ).createNestApplication({ logger: false })
        await app.listen(0, '127.0.0.1')
        origin = await app.getUrl()
    })
    afterAll(() => app.close())
    beforeEach(() => commands.execute.mockReset().mockResolvedValue({ restored: true }))
    const post = (body: unknown, target = id) =>
        fetch(`${origin}/${target}/restore-archived`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body)
        })
    it.each([{ active: true }, { organizationId: 'other' }, { version: 'new' }, []])(
        'rejects injected restoration payload %j',
        async (body) => {
            expect((await post(body)).status).toBe(400)
            expect(commands.execute).not.toHaveBeenCalled()
        }
    )
    it('validates the id before dispatch', async () => {
        expect((await post({}, 'invalid')).status).toBe(406)
        expect(commands.execute).not.toHaveBeenCalled()
    })
    it('dispatches restoration only and forwards the domain authorization failure', async () => {
        expect((await post({})).status).toBe(201)
        expect(commands.execute).toHaveBeenCalledWith(new XpertRestoreArchivedCommand(id))
        commands.execute.mockRejectedValueOnce(new ForbiddenException())
        expect((await post({})).status).toBe(403)
    })
})

import { randomUUID } from 'node:crypto'
import { ForbiddenException } from '@nestjs/common'
import { CreationService, type Context } from './creation.service'
import { installationKey } from './actor'
import { policy } from './policy'

function setup() {
    const userId = randomUUID()
    const origin = {
        userId,
        tenantId: randomUUID(),
        organizationId: randomUUID(),
        creator: randomUUID(),
        thread: randomUUID()
    }
    const context: Context = {
        origin,
        settings: policy.parse({}),
        conversationId: randomUUID(),
        executionId: randomUUID()
    }
    const space = {
        id: randomUUID(),
        tenantId: origin.tenantId,
        organizationId: origin.organizationId,
        ownerId: userId,
        members: [],
        settings: { access: { visibility: 'private' }, system: { kind: 'user-default', userId } }
    }
    const workspace = { findAccessibleWorkspaces: async () => [space] }
    const query = {
        innerJoin: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        getRawMany: jest.fn()
    }
    const db = { getRepository: () => ({ createQueryBuilder: () => query }) }
    const capabilities = {
        setup: async () => ({
            canInstall: true,
            defaultModelId: 'm',
            models: [{ id: 'm', copilotModel: { copilotId: randomUUID(), model: 'm' } }]
        })
    }
    const templates = { getTemplateDetail: async () => ({}) }
    const commands = {
        execute: jest
            .fn()
            .mockResolvedValue({ status: 'interrupted', retryable: true, id: randomUUID(), stage: 'import' })
    }
    const service = new CreationService(
        db as never,
        commands as never,
        workspace as never,
        capabilities as never,
        templates as never,
        null,
        null,
        null
    )
    const input = { title: 'demo', instructions: 'Independent assistant', item: 2 }
    return { service, context, input, query, commands }
}
it('reuses the original item key after HITL resume, using only the bound turn and author', async () => {
    const { service, context, input, query, commands } = setup()
    const message = randomUUID()
    await service.create({ ...context, message }, input)
    expect(query.getRawMany).not.toHaveBeenCalled()
    query.getRawMany.mockResolvedValueOnce([{ id: message }])
    const result = await service.create(context, input)
    expect(result).toMatchObject({ status: 'interrupted', retryable: true })
    expect(query.where).toHaveBeenCalledWith(expect.any(String), {
        executionId: context.executionId,
        conversationId: context.conversationId
    })
    expect(query.andWhere).toHaveBeenCalledWith(expect.any(String), { userId: context.origin.userId })
    const key = installationKey(context.origin, message, 2)
    expect(commands.execute.mock.calls.map(([command]) => command.input.idempotencyKey)).toEqual([key, key])
})
it('stops before installation when a resumed turn is absent or ambiguous', async () => {
    const { service, context, input, query, commands } = setup()
    for (const rows of [[], [{ id: 'a' }, { id: 'b' }]]) {
        query.getRawMany.mockResolvedValueOnce(rows)
        await expect(service.create(context, input)).rejects.toThrow(ForbiddenException)
    }
    await expect(service.create({ ...context, executionId: undefined }, input)).rejects.toThrow(ForbiddenException)
    expect(commands.execute).not.toHaveBeenCalled()
})

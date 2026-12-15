import { Test } from '@nestjs/testing'
import { DataSource } from 'typeorm'
import { randomUUID } from 'node:crypto'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { QueryBus } from '@nestjs/cqrs'
import { GetTemplateInstallationQuery } from '../../plugin-resource/queries/index'
import { ReceiptProvider, receiptCard } from './receipt.provider'
import { sourcePrefix } from './actor'

afterEach(() => jest.restoreAllMocks())
it('refreshes the same receipt only in its originating thread without restarting the installation', async () => {
    const ctx = {
        userId: 'user',
        tenantId: 'tenant',
        organizationId: 'org',
        threadId: 'thread',
        conversationId: 'conversation',
        signal: new AbortController().signal
    }
    const origin = { ...ctx, thread: ctx.threadId, creator: 'creator' }
    jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(ctx.tenantId)
    jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(ctx.userId)
    jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(ctx.organizationId)
    jest.spyOn(RequestContext, 'getLanguageCode').mockReturnValue(undefined)
    const receipt = randomUUID()
    const card = receiptCard({ receipt, stage: 'import', status: 'running' })
    const entries = [{ key: 'row', messageId: 'message', card }]
    const execute = jest.fn(async (query: GetTemplateInstallationQuery) => {
        if (query.keyPrefix !== sourcePrefix(origin)) throw new Error('unrelated source')
        return { receipt: { id: receipt, status: 'succeeded', stage: 'completed' } }
    })
    const database = { getRepository: () => ({ findOneBy: async () => ({ xpertId: origin.creator }) }) }
    const mod = await Test.createTestingModule({
        providers: [
            ReceiptProvider,
            { provide: DataSource, useValue: database },
            { provide: QueryBus, useValue: { execute } }
        ]
    }).compile()
    const provider = mod.get(ReceiptProvider)
    for (const wrong of [
        { userId: 'other' },
        { projectId: 'project' },
        { threadId: 'other' },
        { organizationId: 'other' }
    ]) {
        expect(await provider.resolveMany({ ...ctx, ...wrong }, entries)).toMatchObject([{ status: 'unavailable' }])
    }
    expect(execute).toHaveBeenCalledTimes(1)
    expect(execute).toHaveBeenCalledWith(
        new GetTemplateInstallationQuery(receipt, sourcePrefix({ ...origin, thread: 'other' }))
    )
    execute.mockClear()
    for (let i = 0; i < 2; i++) {
        expect(await provider.resolveMany(ctx, entries)).toMatchObject([
            { key: 'row', status: 'resolved', card: { resource: card.resource, description: 'Installed · completed' } }
        ])
    }
    expect(execute).toHaveBeenCalledWith(new GetTemplateInstallationQuery(receipt, sourcePrefix(origin)))
    execute.mockClear()
    await provider.resolveMany(ctx, [...entries, ...entries])
    expect(execute).toHaveBeenCalledTimes(1)
    await provider.resolveMany({ ...ctx, signal: AbortSignal.abort() }, entries)
    expect(execute).toHaveBeenCalledTimes(1)
    execute.mockRejectedValueOnce(new Error('revoked'))
    expect(await provider.resolveMany(ctx, entries)).toMatchObject([{ status: 'unavailable' }])
    await mod.close()
})

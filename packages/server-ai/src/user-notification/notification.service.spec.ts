import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { QueryBus } from '@nestjs/cqrs'
import { DataSource } from 'typeorm'
import { randomUUID } from 'node:crypto'
import type { ActionNotificationPresentation } from '@xpert-ai/contracts'
import { AnnouncementService } from '../announcement/announcement.service'
import { ActionNotificationSources } from './actions/action-notification.sources'
import { UserNotificationService } from './notification.service'
import { UserNotificationEntity } from './notification.entities'
import { notificationScope } from './notification.scope'
import { OutputDispatch } from './output/output-dispatch'

jest.mock('@xpert-ai/server-core', () => ({ UserOrganization: class {} }))
jest.mock('../chat-conversation/conversation.entity', () => ({ ChatConversation: class {} }))
jest.mock('../announcement/announcement.service', () => ({ AnnouncementService: class {} }))
jest.mock('./notification.entities', () => ({ UserNotificationEntity: class {} }))
jest.mock('./output/output-dispatch', () => ({ OutputDispatch: class {} }))
jest.mock('./notification.scope', () => ({ notificationScope: jest.fn() }))
jest.mock('./notification.outbox', () => ({ enqueueNotification: jest.fn() }))

it.each([
    { state: 'handled', storedState: 'handled', recorded: true, visible: true },
    { state: 'closed', storedState: 'closed', recorded: true, visible: true },
    { state: 'handled', storedState: 'handled', recorded: false, visible: false },
    { state: 'pending', storedState: 'handled', recorded: true, visible: false },
    { state: 'closed', storedState: 'handled', recorded: true, visible: false }
] as const)('returns the recorded action time only for the matching terminal state: %j', async (testCase) => {
    const scope = { tenantId: randomUUID(), userId: randomUUID() }
    jest.mocked(notificationScope).mockReturnValue(scope)
    const resolvedAt = new Date('2026-12-06T07:30:00Z')
    const row = Object.assign(new UserNotificationEntity(), {
        ...scope,
        id: randomUUID(),
        kind: 'action.required',
        actionState: testCase.storedState,
        resolvedAt: testCase.recorded ? resolvedAt : null,
        createdAt: new Date('2026-12-06T06:00:00Z'),
        readAt: new Date('2026-12-06T08:00:00Z'),
        source: { type: 'action', provider: 'approval', key: randomUUID(), version: '1' }
    })
    const presentation: ActionNotificationPresentation = {
        title: 'Approve plan',
        state: testCase.state,
        workbench: {
            target: 'project.pipelines',
            organizationId: null,
            projectId: randomUUID(),
            pipelineInstanceId: randomUUID(),
            pipelineRoundId: randomUUID(),
            pipelineNodeId: randomUUID()
        }
    }
    const query = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getMany: jest.fn(async () => [row])
    }
    const module = await Test.createTestingModule({
        providers: [
            UserNotificationService,
            { provide: DataSource, useValue: { getRepository: () => ({ createQueryBuilder: () => query }) } },
            { provide: ActionNotificationSources, useValue: { resolve: async () => presentation } },
            { provide: AnnouncementService, useValue: {} },
            { provide: QueryBus, useValue: {} },
            { provide: OutputDispatch, useValue: {} }
        ]
    }).compile()
    try {
        const result = await module.get(UserNotificationService).list(0, 30, true, false, true)
        expect(result.items).toMatchObject([
            {
                presentation: { state: testCase.state },
                createdAt: row.createdAt.toISOString(),
                readAt: row.readAt.toISOString(),
                resolvedAt: testCase.visible ? resolvedAt.toISOString() : null
            }
        ])
    } finally {
        await module.close()
    }
})

it('isolates failed action presentations across list, snapshot, count and click without changing pending state', async () => {
    const scope = { tenantId: randomUUID(), userId: randomUUID() }
    jest.mocked(notificationScope).mockReturnValue(scope)
    const rows = ['unavailable', 'healthy'].map((provider) =>
        Object.assign(new UserNotificationEntity(), {
            ...scope,
            id: randomUUID(),
            kind: 'action.required',
            actionState: 'pending',
            readAt: null,
            resolvedAt: null,
            createdAt: new Date(),
            source: { type: 'action', provider, key: randomUUID(), version: '1' }
        })
    )
    const presentation: ActionNotificationPresentation = {
        title: 'Current human action',
        state: 'pending',
        workbench: {
            target: 'project.pipelines',
            organizationId: null,
            projectId: randomUUID(),
            pipelineInstanceId: randomUUID(),
            pipelineRoundId: randomUUID(),
            pipelineNodeId: randomUUID()
        }
    }
    const query = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getMany: jest.fn(async () => rows)
    }
    const transaction = jest.fn()
    const module = await Test.createTestingModule({
        providers: [
            UserNotificationService,
            ActionNotificationSources,
            {
                provide: DataSource,
                useValue: {
                    transaction,
                    getRepository: () => ({
                        createQueryBuilder: () => query,
                        findBy: async () => rows,
                        findOneBy: async ({ id }: { id: string }) => rows.find((row) => row.id === id)
                    })
                }
            },
            { provide: AnnouncementService, useValue: { list: async () => ({ items: [], total: 0 }) } },
            { provide: QueryBus, useValue: {} },
            { provide: OutputDispatch, useValue: {} }
        ]
    }).compile()
    const service = module.get(UserNotificationService)
    const sources = module.get(ActionNotificationSources)
    let available = false
    sources.register({
        key: 'unavailable',
        resolve: async () => {
            if (!available) throw new Error('Provider failed with private-payload')
            return presentation
        }
    })
    const healthy = jest.fn(async () => presentation)
    sources.register({ key: 'healthy', resolve: healthy })
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    try {
        const result = await service.list(0, 30, true, false, true)
        expect(result.items.map((item) => item.id)).toEqual([rows[1].id])
        expect(result).toMatchObject({ nextOffset: 1, hasMore: false })
        expect(await service.snapshot('desktop', true, true)).toMatchObject({
            pendingCount: 1,
            notifications: [{ id: rows[1].id }]
        })
        await expect(service.read(rows[0].id)).rejects.toMatchObject({ status: 404 })
        expect(transaction).not.toHaveBeenCalled()
        expect(rows.every((row) => row.actionState === 'pending' && !row.readAt && !row.resolvedAt)).toBe(true)
        expect(warn).toHaveBeenCalled()
        expect(JSON.stringify(warn.mock.calls)).not.toContain('private-payload')
        available = true
        healthy.mockClear()
        const restored = await service.snapshot('desktop', true, true)
        expect(healthy).toHaveBeenCalledTimes(1)
        expect(restored.pendingCount).toBe(2)
        expect(restored.notifications.map((item) => item.id)).toEqual(rows.map((row) => row.id))
        presentation.workbench = {
            target: 'workbench.view',
            assistantId: randomUUID(),
            organizationId: null,
            projectId: null,
            viewKey: 'orders__review',
            selectionId: 'order-42',
            parameters: { tab: 'evidence' }
        }
        expect(await service.snapshot('desktop', true, true)).toMatchObject({ pendingCount: 0, notifications: [] })
        expect(await service.snapshot('desktop', true, true, true)).toMatchObject({
            pendingCount: 2,
            notifications: [
                { presentation: { workbench: { target: 'workbench.view' } } },
                { presentation: { workbench: { target: 'workbench.view' } } }
            ]
        })
        await expect(service.read(rows[0].id)).rejects.toMatchObject({ status: 404 })
        expect(transaction).not.toHaveBeenCalled()
        expect(await service.read(rows[0].id, true)).toMatchObject({
            notification: { presentation: { workbench: { target: 'workbench.view' } } }
        })
    } finally {
        warn.mockRestore()
        await module.close()
    }
})

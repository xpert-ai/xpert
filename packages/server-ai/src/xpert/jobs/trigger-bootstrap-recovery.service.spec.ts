import { Logger } from '@nestjs/common'
import { XpertPublishTriggersCommand } from '../commands'
import { XpertTriggerBootstrapRecoveryService } from './trigger-bootstrap-recovery.service'

jest.mock('../xpert.entity', () => ({
    Xpert: class MockXpert {}
}))

describe('XpertTriggerBootstrapRecoveryService', () => {
    it('does not restore triggers of an archived Assistant when the service restarts', async () => {
        const { service, commandBus, redisLockService, triggerRegistry } = createService({
            xperts: [{ id: 'archived', active: false }]
        })
        await service.onApplicationBootstrap()
        expect(commandBus.execute).not.toHaveBeenCalled()
        expect(redisLockService.acquireLock).not.toHaveBeenCalled()
        expect(triggerRegistry.get).not.toHaveBeenCalled()
    })
    let logSpy: jest.SpyInstance
    let warnSpy: jest.SpyInstance
    let errorSpy: jest.SpyInstance

    beforeEach(() => {
        logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
        warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
        errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    })

    afterEach(() => {
        jest.restoreAllMocks()
    })

    function createService(params?: {
        xperts?: any[]
        getProvider?: (provider: string) => any
        lockId?: string | null
        commandError?: Error | null
    }) {
        const currentRepository = {
            findOne: jest.fn(async () => params?.xperts?.[0] ?? null)
        }
        const manager = { query: jest.fn(), getRepository: () => currentRepository }
        const repository = {
            find: jest
                .fn()
                .mockResolvedValueOnce(params?.xperts ?? [])
                .mockResolvedValueOnce([]),
            manager: {
                transaction: jest.fn(async (_isolation: string, work: (transaction: typeof manager) => Promise<void>) =>
                    work(manager)
                )
            }
        }
        const commandBus = {
            execute: params?.commandError
                ? jest.fn().mockRejectedValue(params.commandError)
                : jest.fn().mockResolvedValue(undefined)
        }
        const triggerRegistry = {
            get: jest.fn((provider: string) => params?.getProvider?.(provider))
        }
        const redisLockService = {
            acquireLock: jest.fn().mockResolvedValue(params?.lockId ?? 'lock-id'),
            releaseLock: jest.fn().mockResolvedValue(true)
        }

        const service = new XpertTriggerBootstrapRecoveryService(
            repository as any,
            commandBus as any,
            triggerRegistry as any,
            redisLockService as any
        )

        return {
            service,
            repository,
            currentRepository,
            manager,
            commandBus,
            triggerRegistry,
            redisLockService
        }
    }

    it('uses the current graph instead of the graph captured by the startup scan', async () => {
        const snapshot = { id: 'assistant', active: true, graph: { nodes: [] } }
        const current = {
            ...snapshot,
            graph: {
                nodes: [{ type: 'workflow', entity: { type: 'trigger', from: 'schedule', config: { enabled: true } } }]
            }
        }
        const f = createService({ xperts: [snapshot], getProvider: () => ({ bootstrap: { mode: 'replay_publish' } }) })
        f.currentRepository.findOne.mockResolvedValue(current)
        await f.service.onApplicationBootstrap()
        expect(f.commandBus.execute).toHaveBeenCalledWith(expect.objectContaining({ xpert: current }))
        expect(f.currentRepository.findOne).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.objectContaining({ id: snapshot.id, latest: true }),
                loadEagerRelations: false
            })
        )
    })

    it('skips a candidate that is no longer published in the scanned family', async () => {
        const f = createService({ xperts: [{ id: 'removed', active: true }] })
        f.currentRepository.findOne.mockResolvedValue(null)
        await f.service.onApplicationBootstrap()
        expect(f.commandBus.execute).not.toHaveBeenCalled()
        expect(f.redisLockService.acquireLock).not.toHaveBeenCalled()
    })

    it('records transaction failures without replaying the scanned snapshot', async () => {
        const f = createService({ xperts: [{ id: 'assistant', active: true }] })
        f.manager.query.mockRejectedValueOnce(new Error('database unavailable'))
        await expect(f.service.onApplicationBootstrap()).resolves.toBeUndefined()
        expect(f.currentRepository.findOne).not.toHaveBeenCalled()
        expect(f.commandBus.execute).not.toHaveBeenCalled()
        expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('database unavailable'))
    })

    it('replays only providers marked as replay_publish', async () => {
        const owner = {
            id: 'user-1',
            tenantId: 'tenant-1',
            preferredLanguage: 'en',
            role: {
                name: 'ADMIN'
            }
        }
        const xpert = {
            id: 'xpert-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            createdBy: owner,
            graph: {
                nodes: [
                    {
                        type: 'workflow',
                        entity: {
                            type: 'trigger',
                            from: 'schedule',
                            config: { enabled: true, cron: '* * * * *', task: 'tick' }
                        }
                    },
                    {
                        type: 'workflow',
                        entity: {
                            type: 'trigger',
                            from: 'lark',
                            config: { enabled: true, integrationId: 'integration-1' }
                        }
                    }
                ]
            }
        }

        const { service, commandBus, redisLockService } = createService({
            xperts: [xpert],
            getProvider: (provider) => {
                if (provider === 'schedule') {
                    return {
                        bootstrap: {
                            mode: 'replay_publish',
                            critical: false
                        }
                    }
                }
                if (provider === 'lark') {
                    return {
                        bootstrap: {
                            mode: 'skip',
                            critical: false
                        }
                    }
                }
                throw new Error(`Unexpected provider ${provider}`)
            }
        })

        await service.onApplicationBootstrap()

        expect(commandBus.execute).toHaveBeenCalledTimes(1)
        const [command] = commandBus.execute.mock.calls[0]
        expect(command).toBeInstanceOf(XpertPublishTriggersCommand)
        expect(command.options).toEqual(
            expect.objectContaining({
                strict: false,
                providers: ['schedule'],
                context: {
                    user: owner,
                    tenantId: 'tenant-1',
                    organizationId: 'org-1',
                    language: 'en'
                }
            })
        )
        expect(redisLockService.acquireLock).toHaveBeenCalledWith('job:trigger:v2:xpert-1', 10000)
        expect(redisLockService.releaseLock).toHaveBeenCalledWith('job:trigger:v2:xpert-1', 'lock-id')
    })

    it('fails open when provider is missing and records failure summary', async () => {
        const { service, commandBus } = createService({
            xperts: [
                {
                    id: 'xpert-1',
                    graph: {
                        nodes: [
                            {
                                type: 'workflow',
                                entity: {
                                    type: 'trigger',
                                    from: 'unknown',
                                    config: {}
                                }
                            }
                        ]
                    }
                }
            ],
            getProvider: () => {
                throw new Error('provider-not-found')
            }
        })

        await expect(service.onApplicationBootstrap()).resolves.toBeUndefined()

        expect(commandBus.execute).not.toHaveBeenCalled()
        expect(
            warnSpy.mock.calls.some(
                ([message]) =>
                    typeof message === 'string' &&
                    message.includes('"phase":"bootstrap_recovery"') &&
                    message.includes('"provider":"unknown"') &&
                    message.includes('"result":"failed"')
            )
        ).toBe(true)
        expect(
            logSpy.mock.calls.some(
                ([message]) =>
                    typeof message === 'string' &&
                    message.includes('"phase":"bootstrap_recovery_summary"') &&
                    message.includes('"failed":1')
            )
        ).toBe(true)
    })

    it('releases redis lock in finally when replay command fails', async () => {
        const { service, redisLockService } = createService({
            xperts: [
                {
                    id: 'xpert-1',
                    graph: {
                        nodes: [
                            {
                                type: 'workflow',
                                entity: {
                                    type: 'trigger',
                                    from: 'schedule',
                                    config: { enabled: true, cron: '* * * * *', task: 'tick' }
                                }
                            }
                        ]
                    }
                }
            ],
            getProvider: () => ({
                bootstrap: {
                    mode: 'replay_publish',
                    critical: false
                }
            }),
            commandError: new Error('publish failed')
        })

        await expect(service.onApplicationBootstrap()).resolves.toBeUndefined()

        expect(redisLockService.releaseLock).toHaveBeenCalledWith('job:trigger:v2:xpert-1', 'lock-id')
        expect(
            errorSpy.mock.calls.some(
                ([message]) =>
                    typeof message === 'string' &&
                    message.includes('"phase":"bootstrap_recovery"') &&
                    message.includes('"result":"failed"') &&
                    message.includes('publish failed')
            )
        ).toBe(true)
    })
})

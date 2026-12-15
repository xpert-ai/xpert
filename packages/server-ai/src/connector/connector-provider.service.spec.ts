import { RequestScopeLevel } from '@xpert-ai/contracts'
import { ForbiddenException } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { DiscoveryModule, DiscoveryService, Reflector } from '@nestjs/core'
import { Test } from '@nestjs/testing'
import {
    ConnectorStrategyRegistry,
    getDefaultTenantId,
    getTenantGlobalScopeKey,
    RequestContext,
    runWithRequestContext,
    setDefaultTenantId,
    type ConnectorStrategyRuntime
} from '@xpert-ai/plugin-sdk'
import { ConnectorProviderService } from './connector-provider.service'

describe('static Connector strategy tenant lookup', () => {
    it('isolates the target tenant from missing and unrelated contexts and preserves organization precedence', async () => {
        const module = await Test.createTestingModule({
            imports: [DiscoveryModule],
            providers: [
                ConnectorProviderService,
                {
                    provide: ConnectorStrategyRegistry,
                    inject: [DiscoveryService],
                    useFactory: (discovery: DiscoveryService) =>
                        new ConnectorStrategyRegistry(discovery, new Reflector())
                },
                { provide: QueryBus, useValue: { execute: jest.fn(async () => []) } }
            ]
        }).compile()
        const registry = module.get(ConnectorStrategyRegistry)
        const providers = module.get(ConnectorProviderService)
        const original = getDefaultTenantId()
        function register(scopeKey: string) {
            const strategy: ConnectorStrategyRuntime = {
                definition: { provider: 'mail', label: scopeKey, auth: { type: 'oauth2' } }
            }
            registry.register('mail', strategy, { kind: 'builtin', scopeKey })
            return strategy
        }
        try {
            setDefaultTenantId('default')
            const target = register(getTenantGlobalScopeKey('target'))
            register(getTenantGlobalScopeKey('ambient'))
            register('global')
            const org = register('target-org')
            const check = async () => {
                expect(await providers.findRuntime('mail', undefined, 'target')).toBe(target)
                expect(await providers.getRuntime('mail', 'other-org', 'target')).toBe(target)
                expect(await providers.listRuntime(undefined, 'target')).toEqual([target])
                expect(await providers.getRuntime('mail', 'target-org', 'target')).toBe(org)
            }
            await check()
            await new Promise<void>((resolve, reject) => {
                runWithRequestContext(
                    { user: { id: 'actor', tenantId: 'ambient' }, headers: { 'organization-id': 'ambient-org' } },
                    {},
                    () => {
                        void check()
                            .then(() => {
                                expect(RequestContext.currentTenantId()).toBe('ambient')
                                expect(RequestContext.getOrganizationId()).toBe('ambient-org')
                            })
                            .then(resolve, reject)
                    }
                )
            })
            await expect(providers.getRuntime('mail', undefined, ' ')).rejects.toThrow(ForbiddenException)
            const conflict = jest.spyOn(RequestContext, 'getScope').mockReturnValueOnce({
                tenantId: 'ambient',
                organizationId: null,
                level: RequestScopeLevel.TENANT
            })
            await expect(providers.getRuntime('mail', undefined, 'target')).rejects.toThrow(ForbiddenException)
            conflict.mockRestore()
        } finally {
            setDefaultTenantId(original)
            await module.close()
        }
    })
})

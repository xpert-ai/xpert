import { CommandBus } from '@nestjs/cqrs'
import { AsyncLocalStorageProviderSingleton } from '@langchain/core/singletons'
import {
    ActorTokenRuntimeFactoryCapability,
    ConnectorRuntimeFactoryCapability,
    DefaultRuntimeCapabilityRegistry,
    SkillEngineeringRuntimeCapability,
    createRuntimeCapability,
    type SkillEngineeringApi
} from '@xpert-ai/plugin-sdk'
import { AgentMiddlewareRuntimeService } from './middleware-runtime.service'
import { currentSkillInvocation } from '../../../skill-package/governance/skill-invocation'

function fixture() {
    const platform = new DefaultRuntimeCapabilityRegistry()
    platform.register(ActorTokenRuntimeFactoryCapability, { createScopedApi: () => ({ getToken: jest.fn() }) })
    platform.register(ConnectorRuntimeFactoryCapability, {
        createScopedApi: () => ({ getConnector: jest.fn() }),
        resolveSelectedRuntimeBindings: jest.fn()
    })
    const runtime = new AgentMiddlewareRuntimeService(
        {} as never,
        { createScopedApi: () => ({}) } as never,
        { createScopedApi: () => null } as never,
        { createScopedApi: () => ({}) } as never,
        { createScopedApi: () => ({}) } as never,
        platform,
        { createScopedApi: () => ({}) } as never,
        { forView: () => undefined },
        { forTurn: jest.fn() },
        Object.assign(Object.create(CommandBus.prototype) as CommandBus, { execute: jest.fn() }),
        { createScopedApi: jest.fn() }
    )
    return { platform, runtime }
}
const unused = (): never => {
    throw new Error('Unused operation')
}
const api: SkillEngineeringApi = {
    catalog: unused,
    get: unused,
    readFile: unused,
    requests: unused,
    triage: unused,
    author: unused,
    submit: unused,
    startDelivery: unused,
    mine: unused,
    recentReads: unused,
    feedback: unused,
    choose: unused,
    verificationExecutions: unused,
    verify: unused
}

describe('middleware binds skill writes to host execution scope', () => {
    afterEach(() => jest.restoreAllMocks())
    it('keeps the capability absent when the host has not installed its implementation', () => {
        expect(fixture().runtime.createScopedApi().capabilities?.has(SkillEngineeringRuntimeCapability)).toBe(false)
    })
    it('resolves the existing stable key and captures the current child execution for each tool invocation', async () => {
        const f = fixture(),
            seen: unknown[] = []
        const config = jest.spyOn(AsyncLocalStorageProviderSingleton, 'getRunnableConfig').mockReturnValue(undefined)
        f.platform.register(createRuntimeCapability<SkillEngineeringApi>(SkillEngineeringRuntimeCapability.id), {
            ...api,
            triage: async () => {
                const before = currentSkillInvocation()
                await Promise.resolve()
                expect(currentSkillInvocation()).toBe(before)
                seen.push(before)
                throw new Error('probe')
            }
        })
        const bound = f.runtime
            .createScopedApi({ tenantId: 'tenant', organizationId: 'org', userId: 'user', conversationId: 'parent' })
            .capabilities!.require(SkillEngineeringRuntimeCapability)
        config.mockReturnValue({
            configurable: { xpertId: 'child-assistant', conversationId: 'first', executionId: 'first-run' }
        })
        const first = bound.triage('feedback', { expectedRevision: 1, kind: 'data', summary: 'Model text' })
        config.mockReturnValue({
            configurable: { xpertId: 'other-assistant', conversationId: 'second', executionId: 'second-run' }
        })
        const second = bound.triage('feedback', { expectedRevision: 1, kind: 'data', summary: 'Different input' })
        await Promise.allSettled([first, second])
        expect(seen).toEqual([
            expect.objectContaining({
                tenantId: 'tenant',
                userId: 'user',
                conversationId: 'first',
                xpertId: 'child-assistant',
                executionId: 'first-run'
            }),
            expect.objectContaining({
                tenantId: 'tenant',
                userId: 'user',
                conversationId: 'second',
                xpertId: 'other-assistant',
                executionId: 'second-run'
            })
        ])
        expect(currentSkillInvocation()).toBeUndefined()
    })
})

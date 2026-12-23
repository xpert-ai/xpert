import { AsyncLocalStorageProviderSingleton } from '@langchain/core/singletons'
import { DefaultRuntimeCapabilityRegistry, ToolImagesRuntimeCapability } from '@xpert-ai/plugin-sdk'
import { RuntimeService } from '../../runtime/runtime.service'

function fixture() {
    const platform = new DefaultRuntimeCapabilityRegistry()
    const files = { createScopedApi: jest.fn(() => ({ readRuntimeBuffer: jest.fn(), writeRuntimeBuffer: jest.fn() })) }
    const artifacts = { createScopedApi: jest.fn(() => ({})) }
    const runtime = Reflect.construct(RuntimeService, [
        {},
        { createScopedApi: () => ({}) },
        files,
        artifacts,
        { createScopedApi: () => ({}) },
        platform,
        { createScopedApi: jest.fn() },
        { createScopedApi: jest.fn(), resolveSelectedRuntimeBindings: jest.fn() },
        { createScopedApi: jest.fn() },
        { createScopedApi: jest.fn() },
        { createScopedApi: () => ({}) },
        { forView: () => undefined },
        { forTurn: () => undefined },
        {},
        { createScopedApi: jest.fn() }
    ]) as RuntimeService
    return { runtime, files, artifacts }
}

describe('middleware tool image capability composition', () => {
    afterEach(() => jest.restoreAllMocks())
    it('does not expose storage capability without a host-bound workspace owner', () => {
        const f = fixture()
        expect(f.runtime.createScopedApi().capabilities?.has(ToolImagesRuntimeCapability)).toBe(false)
    })
    it('resolves child conversation identity lazily and rebuilds workspace/artifact scopes for every invocation', async () => {
        const f = fixture()
        const config = jest.spyOn(AsyncLocalStorageProviderSingleton, 'getRunnableConfig')
        config.mockReturnValue(undefined)
        const scope = {
            tenantId: 'tenant',
            organizationId: 'org',
            userId: 'user',
            projectId: 'project',
            xpertId: 'assistant',
            conversationId: 'parent'
        }
        const api = f.runtime.createScopedApi(scope).capabilities!.require(ToolImagesRuntimeCapability)
        config.mockReturnValue({
            configurable: { conversationId: 'child', executionId: 'child-execution', xpertId: 'child-assistant' }
        })
        expect(await api.prepareModelInput([], ['view_image'])).toEqual({ messages: [] })
        expect(f.files.createScopedApi).toHaveBeenLastCalledWith(
            expect.objectContaining({
                ...scope,
                conversationId: 'child',
                executionId: 'child-execution',
                xpertId: 'child-assistant'
            })
        )
        expect(f.artifacts.createScopedApi).toHaveBeenLastCalledWith(
            expect.objectContaining({ conversationId: 'child', projectId: 'project' })
        )
        config.mockReturnValue({ configurable: { conversation_id: 'second-child', executionId: 'second-execution' } })
        await api.prepareModelInput([], ['view_image'])
        expect(f.files.createScopedApi).toHaveBeenLastCalledWith(
            expect.objectContaining({ conversationId: 'second-child', executionId: 'second-execution' })
        )
    })
    it('does not silently succeed when no execution conversation can be resolved', async () => {
        const f = fixture()
        jest.spyOn(AsyncLocalStorageProviderSingleton, 'getRunnableConfig').mockReturnValue(undefined)
        const api = f.runtime
            .createScopedApi({ projectId: 'project', tenantId: 'tenant', organizationId: 'org', userId: 'user' })
            .capabilities!.require(ToolImagesRuntimeCapability)
        await expect(api.prepareModelInput([], ['view_image'])).rejects.toThrow()
    })
})

import { DefaultRuntimeCapabilityRegistry, ProjectProvisioningRuntimeCapability } from '@xpert-ai/plugin-sdk'
import { RuntimeService } from '../../runtime/runtime.service'

it('inherits project provisioning registered after the Agent facade is constructed', async () => {
    const input = { projectId: 'project-1', xpertId: 'xpert-1' }
    const purge = jest.fn().mockResolvedValue({ projectId: input.projectId, deleted: true })
    const platform = new DefaultRuntimeCapabilityRegistry()
    const runtime = Reflect.construct(RuntimeService, [
        {},
        { createScopedApi: () => ({}) },
        {},
        { createScopedApi: () => ({}) },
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
    const implementation = { ensure: jest.fn(), purge }
    platform.register(ProjectProvisioningRuntimeCapability, implementation)
    const capability = runtime.api.capabilities?.require(ProjectProvisioningRuntimeCapability)
    expect(capability).toBe(implementation)
    expect(await capability?.purge?.(input)).toEqual({ projectId: input.projectId, deleted: true })
    expect(purge).toHaveBeenCalledWith(input)

    const denied = new Error('Project purge denied')
    purge.mockRejectedValueOnce(denied)
    await expect(capability?.purge?.(input)).rejects.toBe(denied)
})

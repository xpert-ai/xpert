jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { Test } from '@nestjs/testing'
import { CommandBus } from '@nestjs/cqrs'
import { getRepositoryToken } from '@nestjs/typeorm'
import { PluginInstance, LOADED_PLUGINS } from '@xpert-ai/server-core'
import { SandboxModule } from '../sandbox.module'
import { SandboxManagedServiceEntity } from '../sandbox-managed-service.entity'
import { PluginSandboxOperationsService } from './plugin-operations.service'
import { VOLUME_CLIENT, WorkspacePathMapperFactory } from '../../shared/volume'

it('registers the operation capability and resolves its explicit host dependencies through Nest', async () => {
    expect(Reflect.getMetadata('providers', SandboxModule)).toContain(PluginSandboxOperationsService)
    const processes = {},
        plugins = {},
        volumes = { resolve: jest.fn() }
    const commands = { execute: jest.fn().mockRejectedValue(new Error('Actor revoked')) }
    const module = await Test.createTestingModule({
        providers: [
            PluginSandboxOperationsService,
            { provide: getRepositoryToken(SandboxManagedServiceEntity), useValue: processes },
            { provide: getRepositoryToken(PluginInstance), useValue: plugins },
            { provide: CommandBus, useValue: commands },
            { provide: VOLUME_CLIENT, useValue: volumes },
            { provide: WorkspacePathMapperFactory, useValue: {} },
            { provide: LOADED_PLUGINS, useValue: [] }
        ]
    }).compile()
    try {
        const api = module.get(PluginSandboxOperationsService).createScopedApi({
            tenantId: '00000000-0000-4000-8000-000000000001',
            organizationId: '00000000-0000-4000-8000-000000000002',
            userId: '00000000-0000-4000-8000-000000000003',
            pluginName: '@fixture/plugin'
        })
        await expect(
            api.prepare({ operationId: '00000000-0000-4000-8000-000000000004', provider: 'fixture' })
        ).rejects.toThrow('Actor revoked')
        expect(commands.execute).toHaveBeenCalledTimes(1)
        expect(volumes.resolve).not.toHaveBeenCalled()
    } finally {
        await module.close()
    }
})

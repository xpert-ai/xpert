import { AuthorizationService } from '@xpert-ai/server-core'
import { DataSource } from 'typeorm'
import { WorkspaceAccessRuntimeService } from '../../xpert-workspace/runtime/workspace-access-runtime.service'
import { Global, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import {
    ProjectAccessRuntimeCapability,
    WorkspaceAccessRuntimeCapability,
    WorkspaceFilesRuntimeCapability,
    StrategyBus,
    XPERT_RUNTIME_CAPABILITIES_TOKEN,
    type RuntimeCapabilityRegistry
} from '@xpert-ai/plugin-sdk'
import { WorkspaceFilesRuntimeModule } from './workspace-files-runtime.module'
import { WorkspaceFilesRuntimeCapabilityService } from './workspace-files-runtime-capability.service'
import { VOLUME_CLIENT } from '../volume'

@Global()
@Module({
    providers: [
        StrategyBus,
        { provide: AuthorizationService, useValue: {} },
        {
            provide: DataSource,
            useValue: { entityMetadatas: [], options: { type: 'postgres' }, getRepository: () => ({}) }
        }
    ],
    exports: [StrategyBus, DataSource, AuthorizationService]
})
class TestInfrastructureModule {}

describe('Workspace files runtime module', () => {
    it('registers the capability through the real runtime module and provider explorer', async () => {
        const builder = Test.createTestingModule({ imports: [TestInfrastructureModule, WorkspaceFilesRuntimeModule] })
            .overrideProvider(VOLUME_CLIENT)
            .useValue({ resolve: jest.fn() })
        const module = await builder.compile()
        try {
            await module.init()
            const registry = module.get<RuntimeCapabilityRegistry>(XPERT_RUNTIME_CAPABILITIES_TOKEN)
            expect(registry.get(WorkspaceAccessRuntimeCapability)).toBe(module.get(WorkspaceAccessRuntimeService))
            expect(registry.get(ProjectAccessRuntimeCapability)).toBeDefined()
            expect(registry.get(WorkspaceFilesRuntimeCapability)).toBe(
                module.get(WorkspaceFilesRuntimeCapabilityService)
            )
        } finally {
            await module.close()
        }
    })
})

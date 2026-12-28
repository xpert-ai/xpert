import { Module } from '@nestjs/common'
import { DiscoveryModule } from '@nestjs/core'
import {
    PROJECT_PIPELINE_RUNTIME_ADAPTER_REGISTRY_TOKEN,
    ProjectPipelineContributionRegistry,
    ProjectPipelineRuntimeAdapterRegistry,
    SopHandoffProviderRegistry
} from '@xpert-ai/plugin-sdk'

/** Authoring and execution share the same scoped registrations without importing each other's services. */
@Module({
    imports: [DiscoveryModule],
    providers: [
        ProjectPipelineContributionRegistry,
        ProjectPipelineRuntimeAdapterRegistry,
        SopHandoffProviderRegistry,
        {
            provide: PROJECT_PIPELINE_RUNTIME_ADAPTER_REGISTRY_TOKEN,
            useExisting: ProjectPipelineRuntimeAdapterRegistry
        }
    ],
    exports: [
        ProjectPipelineContributionRegistry,
        ProjectPipelineRuntimeAdapterRegistry,
        SopHandoffProviderRegistry,
        PROJECT_PIPELINE_RUNTIME_ADAPTER_REGISTRY_TOKEN
    ]
})
export class ProjectPipelineRegistryModule {}

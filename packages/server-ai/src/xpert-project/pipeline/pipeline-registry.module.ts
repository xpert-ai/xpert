import { Module } from '@nestjs/common'
import { DiscoveryModule } from '@nestjs/core'
import { ProjectPipelineContributionRegistry, ProjectPipelineRuntimeAdapterRegistry } from '@xpert-ai/plugin-sdk'

/** Authoring and execution share the same scoped registrations without importing each other's services. */
@Module({
    imports: [DiscoveryModule],
    providers: [ProjectPipelineContributionRegistry, ProjectPipelineRuntimeAdapterRegistry],
    exports: [ProjectPipelineContributionRegistry, ProjectPipelineRuntimeAdapterRegistry]
})
export class ProjectPipelineRegistryModule {}

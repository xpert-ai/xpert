jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { Global, Module } from '@nestjs/common'
import {
    ProjectPipelineContributionRegistry,
    ProjectPipelineRuntimeAdapterRegistry,
    StrategyBus
} from '@xpert-ai/plugin-sdk'
import { ProjectPipelineRegistryModule } from '../../pipeline/pipeline-registry.module'
// Load the real host module graph; no optional injection or ModuleRef fallback may hide a missing dependency.
import { XpertProjectModule } from '../../project.module'
import { AgentPluginModule } from '../../../agent-plugin/agent-plugin.module'
import { MODULE_METADATA } from '@nestjs/common/constants'
import { AgentPluginPublication } from '../../../agent-plugin/persistence/agent-plugin-publication.entity'
import { AgentPluginPublicationService } from '../../../agent-plugin/publication/publication.service'
import { PipelinePublicationWorkarea } from '../../../agent-plugin/publication/publication-workarea.service'
import { AgentPipelineTemplateResources } from '../../../agent-plugin/pipeline-templates/template-resources.service'
import { AgentPipelineTemplateValidation } from '../../../agent-plugin/pipeline-templates/template-validation.service'
import { AgentPluginService } from '../../../agent-plugin/packages/agent-plugin.service'
import { AgentPluginInstallationsService } from '../../../agent-plugin/installations/agent-plugin-installations.service'
import { AgentProjectRuntime } from '../../../agent-plugin/projects/project-runtime.service'
import { AgentProjectSubject } from '../../../agent-plugin/projects/project-subject'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import { XpertWorkAreaResolver } from '../../../shared/volume/work-area'
import { ProjectPipelineCatalogService } from '../../pipeline/configuration/pipeline-catalog.service'
import { PipelineAuthoringMiddleware } from './pipeline-authoring.middleware'
import { ContentFileOwnershipService } from '../../../shared/volume/content-file-ownership.service'

@Global()
@Module({ providers: [StrategyBus], exports: [StrategyBus] })
class StrategyFixtureModule {}

it('links actual publication, validation, resource and stage providers through explicit Nest dependencies', async () => {
    const providers = [
        AgentPluginPublicationService,
        PipelinePublicationWorkarea,
        AgentPipelineTemplateResources,
        AgentPipelineTemplateValidation,
        AgentProjectRuntime,
        PipelineAuthoringMiddleware
    ]
    const dependencies = [
        ContentFileOwnershipService,
        CommandBus,
        QueryBus,
        AgentPluginService,
        AgentPluginInstallationsService,
        AgentProjectSubject,
        ProjectAccessRuntimeService,
        XpertWorkAreaResolver,
        ProjectPipelineCatalogService
    ]
    const module = await Test.createTestingModule({
        imports: [StrategyFixtureModule, ProjectPipelineRegistryModule],
        providers: [
            ...providers,
            ...dependencies.map((provide) => ({ provide, useValue: {} })),
            { provide: getRepositoryToken(AgentPluginPublication), useValue: {} }
        ]
    }).compile()
    try {
        for (const provider of providers) expect(module.get<unknown>(provider)).toBeInstanceOf(provider)
        expect(Reflect.getMetadata(MODULE_METADATA.PROVIDERS, XpertProjectModule)).toContain(
            PipelineAuthoringMiddleware
        )
        for (const provider of providers.slice(0, 4))
            expect(Reflect.getMetadata(MODULE_METADATA.EXPORTS, AgentPluginModule)).toContain(provider)
        for (const owner of [AgentPluginModule, XpertProjectModule]) {
            expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, owner)).toContain(ProjectPipelineRegistryModule)
            for (const registry of [ProjectPipelineContributionRegistry, ProjectPipelineRuntimeAdapterRegistry])
                expect(Reflect.getMetadata(MODULE_METADATA.PROVIDERS, owner)).not.toContain(registry)
        }
        expect(module.get(ProjectPipelineContributionRegistry)).toBeInstanceOf(ProjectPipelineContributionRegistry)
        expect(module.get(ProjectPipelineRuntimeAdapterRegistry)).toBeInstanceOf(ProjectPipelineRuntimeAdapterRegistry)
    } finally {
        await module.close()
    }
})

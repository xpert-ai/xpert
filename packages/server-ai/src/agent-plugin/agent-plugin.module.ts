import { RuntimeResourceCommandsService } from './commands/runtime-resource-commands.service'
import { RuntimeResourceCatalogCache } from './catalog/runtime-catalog.cache'
import { RuntimeCatalogSubscriber } from './catalog/runtime-catalog.subscriber'
import { ResourceSkillInstructionsHandler } from './commands/resource-skill-instructions.handler'
import {
    AuthorizeTemplateExecutionHandler,
    ResolveTemplateExecutionHandler
} from './templates/resolve-template-execution.command'
import { AgentPluginMaintenanceController } from './maintenance/agent-plugin-maintenance.controller'
import { AgentPluginCleanupService } from './maintenance/agent-plugin-cleanup.service'
import { AgentPluginUpdateService } from './maintenance/agent-plugin-update.service'
import { AgentPluginUpdateStore } from './maintenance/agent-plugin-update.store'
import { CqrsModule } from '@nestjs/cqrs'
import { InstallAgentPluginTemplateResourcesHandler } from './templates/install-template-resources.handler'
import { ImportDefaultAgentPluginsHandler } from './defaults/import-default-agent-plugins.handler'
import { DefaultAgentPluginsService } from './defaults/default-agent-plugins.service'
import { DefaultAgentPluginsStore } from './defaults/default-agent-plugins.store'
import { DefaultAgentPluginsImporter } from './defaults/default-agent-plugins.importer'
import { Global, Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AgentPluginPackage, AgentResourceBinding } from './persistence/agent-plugin.entity'
import { AgentPluginService } from './packages/agent-plugin.service'
import { RuntimeResourceService } from './runtime/runtime-resource.service'
import { AgentPluginController } from './packages/agent-plugin.controller'
import { ConnectorModule } from '../connector/connector.module'
import { AgentPluginConnectorService } from './connectors/agent-plugin-connector.service'
import { AgentPluginInstallationsService } from './installations/agent-plugin-installations.service'
import { PluginResourceModule } from '../plugin-resource/plugin-resource.module'
import {
    AgentPluginTemplateService,
    AgentPluginTemplatesHandler,
    ResolveAgentPluginTemplateDependencyHandler,
    AssertAgentPluginTemplateDependencyHandler
} from './templates/agent-plugin-template.handler'
import { QueryHandlers as ConnectorQueryHandlers } from './connectors/queries/handlers'
import { QueryHandlers as ProjectAppQueryHandlers } from './projects/queries/handlers'
import { CommandHandlers as ProjectAppCommandHandlers } from './projects/commands/handlers'
import { AgentProjectRuntime } from './projects/project-runtime.service'
import { AgentProjectSubject } from './projects/project-subject'
import { XpertProjectAccessModule } from '../xpert-project/project-access.module'
import { ArtifactsModule } from '../artifacts/artifacts.module'
import { AgentProjectEvidence } from './projects/project-evidence.service'
import { agentProjectStageAdapters } from './projects/project-stage.adapters'
import { ListAgentPluginApplicationsHandler } from './applications/queries/handlers/list-applications.handler'
import { AgentProjectPipelineContribution } from './projects/project-pipeline.contribution'
import { AgentPipelineTemplateResources } from './pipeline-templates/template-resources.service'
import { AgentPipelineTemplateValidation } from './pipeline-templates/template-validation.service'
import { QueryHandlers as PipelineTemplateQueryHandlers } from './pipeline-templates/queries/handlers'
import { CommandHandlers as PipelineTemplateCommandHandlers } from './pipeline-templates/commands/handlers'
import { AgentPluginPublication } from './persistence/agent-plugin-publication.entity'
import { AgentPluginPublicationService } from './publication/publication.service'
import { PipelinePublicationWorkarea } from './publication/publication-workarea.service'
import { VolumeModule } from '../shared/volume/volume.module'
import { ProjectPipelineRegistryModule } from '../xpert-project/pipeline/pipeline-registry.module'
import { PipelineTemplateManagement } from './pipeline-templates/template-management.service'
import { PipelineTemplateManagementController } from './pipeline-templates/template-management.controller'
import {
    PROJECT_PIPELINE_RUNTIME_ADAPTER_REGISTRY_TOKEN,
    ProjectPipelineRuntimeAdapterRegistry
} from '@xpert-ai/plugin-sdk'

@Global()
@Module({
    imports: [
        CqrsModule,
        TypeOrmModule.forFeature([AgentPluginPackage, AgentResourceBinding, AgentPluginPublication]),
        VolumeModule,
        ProjectPipelineRegistryModule,
        XpertProjectAccessModule,
        ArtifactsModule,
        ConnectorModule,
        PluginResourceModule
    ],
    controllers: [AgentPluginController, AgentPluginMaintenanceController, PipelineTemplateManagementController],
    providers: [
        PipelineTemplateManagement,
        AgentPipelineTemplateResources,
        AgentPipelineTemplateValidation,
        PipelinePublicationWorkarea,
        AgentPluginPublicationService,
        ...PipelineTemplateQueryHandlers,
        ...PipelineTemplateCommandHandlers,
        ListAgentPluginApplicationsHandler,
        ...ProjectAppQueryHandlers,
        ...ProjectAppCommandHandlers,
        AgentProjectRuntime,
        AgentProjectSubject,
        AgentProjectEvidence,
        AgentProjectPipelineContribution,
        ...agentProjectStageAdapters,
        RuntimeResourceCatalogCache,
        RuntimeCatalogSubscriber,
        RuntimeResourceCommandsService,
        ResourceSkillInstructionsHandler,
        ResolveTemplateExecutionHandler,
        AuthorizeTemplateExecutionHandler,
        AgentPluginCleanupService,
        AgentPluginUpdateService,
        AgentPluginUpdateStore,
        InstallAgentPluginTemplateResourcesHandler,
        AgentPluginTemplateService,
        AgentPluginTemplatesHandler,
        ResolveAgentPluginTemplateDependencyHandler,
        AssertAgentPluginTemplateDependencyHandler,
        AgentPluginService,
        ImportDefaultAgentPluginsHandler,
        DefaultAgentPluginsService,
        DefaultAgentPluginsStore,
        DefaultAgentPluginsImporter,
        RuntimeResourceService,
        AgentPluginConnectorService,
        ...ConnectorQueryHandlers,
        AgentPluginInstallationsService,
        { provide: 'XpertAgentPluginService', useExisting: AgentPluginService },
        { provide: 'XpertRuntimeResourceService', useExisting: RuntimeResourceService },
        {
            provide: PROJECT_PIPELINE_RUNTIME_ADAPTER_REGISTRY_TOKEN,
            useExisting: ProjectPipelineRuntimeAdapterRegistry
        }
    ],
    exports: [
        AgentPluginPublicationService,
        AgentPipelineTemplateResources,
        AgentPipelineTemplateValidation,
        PipelinePublicationWorkarea,
        AgentPluginInstallationsService,
        RuntimeResourceCommandsService,
        AgentPluginService,
        RuntimeResourceService,
        PROJECT_PIPELINE_RUNTIME_ADAPTER_REGISTRY_TOKEN,
        'XpertAgentPluginService',
        'XpertRuntimeResourceService'
    ]
})
export class AgentPluginModule {}

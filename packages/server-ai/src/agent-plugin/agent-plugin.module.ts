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
import { QueryHandlers as PipelineTemplateQueryHandlers } from './pipeline-templates/queries/handlers'
import { CommandHandlers as PipelineTemplateCommandHandlers } from './pipeline-templates/commands/handlers'

@Global()
@Module({
    imports: [
        CqrsModule,
        TypeOrmModule.forFeature([AgentPluginPackage, AgentResourceBinding]),
        XpertProjectAccessModule,
        ArtifactsModule,
        ConnectorModule,
        PluginResourceModule
    ],
    controllers: [AgentPluginController, AgentPluginMaintenanceController],
    providers: [
        AgentPipelineTemplateResources,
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
        { provide: 'XpertRuntimeResourceService', useExisting: RuntimeResourceService }
    ],
    exports: [
        AgentPipelineTemplateResources,
        AgentPluginInstallationsService,
        RuntimeResourceCommandsService,
        AgentPluginService,
        RuntimeResourceService,
        'XpertAgentPluginService',
        'XpertRuntimeResourceService'
    ]
})
export class AgentPluginModule {}

import { McpTemplatesHandler } from './mcp-templates.handler'
import { RecomposeAssistantCapabilitiesHandler } from './capabilities/recompose-capabilities.handler'
import { TemplatePublicationStore } from './lifecycle/template-publication.store'
import { TenantModule, UserModule } from '@xpert-ai/server-core'
import { forwardRef, Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { CqrsModule } from '@nestjs/cqrs'
import { DiscoveryModule, RouterModule } from '@nestjs/core'
import { SkillPackageModule } from '../skill-package'
import { SkillRepository } from '../skill-repository'
import { SkillRepositoryModule } from '../skill-repository/skill-repository.module'
import { SkillRepositoryIndexModule } from '../skill-repository/repository-index/skill-repository-index.module'
import { XpertWorkspace } from '../xpert-workspace/workspace.entity'
import { TemplateSkillSyncService } from './template-skill-sync.service'
import { XpertTemplateService } from './xpert-template.service'
import { XpertTemplateController } from './xpert-template.controller'
import { XpertTemplate } from './xpert-template.entity'
import { AssistantCapabilityProviderRegistry } from '@xpert-ai/plugin-sdk'
import { AssistantCapabilityService } from './capabilities/assistant-capability.service'
import { RealtimeModelCatalog, RealtimeVoiceCapabilityProvider } from './capabilities/realtime-voice.capability'
import { DesktopComputerCapabilityProvider, DesktopShellCapabilityProvider } from './capabilities/builtin-capabilities'
import { WorkspaceAgenticManagementCapabilityProvider } from './capabilities/workspace-agentic-management.capability'
import { CommandHandlers } from './commands/handlers'

@Module({
    imports: [
        RouterModule.register([{ path: '/xpert-template', module: XpertTemplateModule }]),
        TypeOrmModule.forFeature([XpertTemplate, SkillRepository, XpertWorkspace]),
        TenantModule,
        UserModule,
        CqrsModule,
        // Skill repositories load this module through SkillPackageModule as well.
        forwardRef(() => SkillRepositoryModule),
        SkillRepositoryIndexModule,
        forwardRef(() => SkillPackageModule),
        DiscoveryModule
    ],
    controllers: [XpertTemplateController],
    providers: [
        McpTemplatesHandler,
        TemplatePublicationStore,
        XpertTemplateService,
        ...CommandHandlers,
        TemplateSkillSyncService,
        AssistantCapabilityService,
        RecomposeAssistantCapabilitiesHandler,
        AssistantCapabilityProviderRegistry,
        DesktopComputerCapabilityProvider,
        DesktopShellCapabilityProvider,
        WorkspaceAgenticManagementCapabilityProvider,
        RealtimeModelCatalog,
        RealtimeVoiceCapabilityProvider
    ],
    exports: [
        TemplatePublicationStore,
        XpertTemplateService,
        TemplateSkillSyncService,
        AssistantCapabilityService,
        AssistantCapabilityProviderRegistry
    ]
})
export class XpertTemplateModule {}

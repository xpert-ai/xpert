import { AssistantSharingModule } from '../xpert/sharing/sharing.module'
import { CqrsModule } from '@nestjs/cqrs'
import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { Xpert } from '../xpert/xpert.entity'
import { XpertWorkspaceModule } from '../xpert-workspace'
import { XpertTemplateModule } from '../xpert-template/xpert-template.module'
import { XpertAccessRequest } from './xpert-access-request.entity'
import { XpertMarketplaceController } from './xpert-marketplace.controller'
import { XpertMarketplaceService } from './xpert-marketplace.service'
import { XpertMarketplaceViewProvider } from './xpert-marketplace-view.provider'
import { ConnectorCatalogViewProvider } from './connector-catalog-view.provider'
import { ConnectorModule } from '../connector/connector.module'
import { SkillPackageModule } from '../skill-package/skill-package.module'
import { SkillRepositoryIndexModule } from '../skill-repository/repository-index/skill-repository-index.module'
import { SkillCatalogViewProvider } from './skill-catalog-view.provider'
import { TemplateCatalogViewProvider } from './template-catalog-view.provider'
import { AllCatalogViewProvider } from './all-catalog-view.provider'
import { PluginResourceModule } from '../plugin-resource'

@Module({
    imports: [
        CqrsModule,
        AssistantSharingModule,
        TypeOrmModule.forFeature([Xpert, XpertAccessRequest]),
        XpertWorkspaceModule,
        XpertTemplateModule,
        ConnectorModule,
        SkillRepositoryIndexModule,
        SkillPackageModule,
        PluginResourceModule
    ],
    controllers: [XpertMarketplaceController],
    providers: [
        XpertMarketplaceService,
        XpertMarketplaceViewProvider,
        ConnectorCatalogViewProvider,
        SkillCatalogViewProvider,
        TemplateCatalogViewProvider,
        AllCatalogViewProvider
    ],
    exports: [
        XpertMarketplaceService,
        XpertMarketplaceViewProvider,
        ConnectorCatalogViewProvider,
        SkillCatalogViewProvider,
        TemplateCatalogViewProvider,
        AllCatalogViewProvider
    ]
})
export class XpertMarketplaceModule {}

import { Injectable } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { AiModelTypeEnum, LanguagesEnum, PluginTemplateApplicationSummary } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { Repository } from 'typeorm'
import { Xpert } from '../../xpert/xpert.entity'
import { XpertWorkspace } from '../../xpert-workspace/workspace.entity'
import { TemplateModelCatalog } from '../../xpert-template/capabilities/template-model-option'
import { XpertTemplateService } from '../../xpert-template/xpert-template.service'
import { PluginApplicationSuiteService } from '../application-suite/plugin-application-suite.service'
import { PluginApplicationInstallation } from '../plugin-application-installation.entity'
import { applicationModelOptions } from './application-models'
import { applicationTemplateId } from './application-template-id'

@Injectable()
export class ApplicationAssistantModelsService {
    constructor(
        @InjectRepository(Xpert) private readonly xperts: Repository<Xpert>,
        @InjectRepository(XpertWorkspace) private readonly workspaces: Repository<XpertWorkspace>,
        private readonly templates: XpertTemplateService,
        private readonly suites: PluginApplicationSuiteService,
        private readonly queries: QueryBus
    ) {}

    async existingWorkspace(installation?: PluginApplicationInstallation | null) {
        return installation?.workspaceId
            ? this.workspaces.findOne({
                  where: {
                      id: installation.workspaceId,
                      tenantId: installation.tenantId,
                      organizationId: installation.organizationId,
                      ...(installation.ownerUserId ? { ownerId: installation.ownerUserId } : {})
                  }
              })
            : null
    }

    async existingSingle(installation?: PluginApplicationInstallation | null) {
        return installation?.xpertId && installation.workspaceId
            ? this.xperts.findOne({
                  where: {
                      id: installation.xpertId,
                      latest: true,
                      tenantId: installation.tenantId,
                      organizationId: installation.organizationId,
                      workspaceId: installation.workspaceId
                  }
              })
            : null
    }

    async preflight(
        application: PluginTemplateApplicationSummary,
        installation?: PluginApplicationInstallation | null
    ) {
        if (!application.config.modelRequirements?.primary) return { required: false, models: [] }
        const workspace = await this.existingWorkspace(installation)
        const keys = application.config.assistantSuite
            ? await this.suites.pendingTemplates(application, workspace ? installation : null)
            : workspace && (await this.existingSingle(installation))
              ? []
              : [application.assistantTemplateKey]
        if (!keys.length) return { required: false, models: [] }
        const language = (RequestContext.getLanguageCode() as LanguagesEnum) || LanguagesEnum.English
        const catalog = new TemplateModelCatalog(this.queries)
        const checks = await Promise.all(
            [...new Set(keys)].map((key) =>
                this.templates.getTemplateModelSetup(applicationTemplateId(application, key), language, catalog)
            )
        )
        const models = await applicationModelOptions(this.queries, AiModelTypeEnum.LLM, undefined, catalog)
        return {
            required: true,
            catalog: models,
            models: models.filter((model) =>
                checks.every((check) => !check.requiresModel || check.models.some((option) => option.id === model.id))
            )
        }
    }
}

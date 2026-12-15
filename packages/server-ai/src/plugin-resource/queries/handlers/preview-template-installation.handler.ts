import { QueryHandler, IQueryHandler } from '@nestjs/cqrs'
import { PreviewTemplateInstallationQuery } from '../preview-template-installation.query'
import { TemplateReadinessService } from '../../template-installation/template-readiness.service'
import {
    installationHash,
    templateInstallationSourceHash
} from '../../template-installation/template-installation-source'

@QueryHandler(PreviewTemplateInstallationQuery)
export class PreviewTemplateInstallationHandler implements IQueryHandler<PreviewTemplateInstallationQuery> {
    constructor(private readonly readiness: TemplateReadinessService) {}

    async execute({ template, workspaceId }: PreviewTemplateInstallationQuery) {
        const checked = await this.readiness.prepare(template, workspaceId)
        return {
            sourceHash: templateInstallationSourceHash(template),
            dependencies: installationHash(checked.readiness.dependencies)
        }
    }
}

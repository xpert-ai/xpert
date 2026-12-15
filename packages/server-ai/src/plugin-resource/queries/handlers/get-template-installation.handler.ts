import { QueryHandler, IQueryHandler } from '@nestjs/cqrs'
import { GetTemplateInstallationQuery } from '../get-template-installation.query'
import { TemplateInstallationService } from '../../template-installation/template-installation.service'

@QueryHandler(GetTemplateInstallationQuery)
export class GetTemplateInstallationHandler implements IQueryHandler<GetTemplateInstallationQuery> {
    constructor(private readonly installations: TemplateInstallationService) {}

    execute(query: GetTemplateInstallationQuery) {
        return this.installations.getForSource(query.id, query.keyPrefix)
    }
}

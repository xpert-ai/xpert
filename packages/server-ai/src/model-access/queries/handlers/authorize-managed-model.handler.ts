import { IQueryHandler, QueryHandler, QueryBus } from '@nestjs/cqrs'
import { MembershipService } from '../../../membership/membership.service'
import { authorizeManagedModel } from '../../managed-model-invocation'
import { ModelAccessTargetsService } from '../../catalog/model-access-targets.service'
import { AuthorizeManagedModelQuery, ManagedModelInvocation } from '../index'

@QueryHandler(AuthorizeManagedModelQuery)
export class AuthorizeManagedModelHandler implements IQueryHandler<AuthorizeManagedModelQuery> {
    constructor(
        private readonly targets: ModelAccessTargetsService,
        private readonly membership: MembershipService,
        private readonly queries: QueryBus
    ) {}

    async execute(query: AuthorizeManagedModelQuery): Promise<ManagedModelInvocation> {
        return authorizeManagedModel(query, this.queries, this.targets, this.membership)
    }
}

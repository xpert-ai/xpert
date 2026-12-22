import type { IApiPrincipal } from '@xpert-ai/contracts'
import {
    applyDecorators,
    CanActivate,
    ExecutionContext,
    ForbiddenException,
    Injectable,
    UseGuards
} from '@nestjs/common'
import { ResourceAction } from '@xpert-ai/server-core'

@Injectable()
export class KnowledgebaseOwnerGuard implements CanActivate {
    canActivate(context: ExecutionContext) {
        const { user, params } = context.switchToHttp().getRequest<{ user?: IApiPrincipal; params: { id: string } }>()
        const scope = user?.resourceScope
        if (!user?.apiKey || (scope && (scope.kind !== 'knowledgebase' || scope.knowledgebaseId !== params.id)))
            throw new ForbiddenException()
        return true
    }
}

export const KnowledgebaseOperation = () =>
    applyDecorators(ResourceAction('knowledgebase.access'), UseGuards(KnowledgebaseOwnerGuard))

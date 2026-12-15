import { AIPermissionsEnum, type IUser } from '@xpert-ai/contracts'
import { Injectable, CanActivate, ExecutionContext, ForbiddenException, Optional } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import {
    AuthorizationService,
    getEndpointAuthorization,
    RESOURCE_ACTION_METADATA,
    type ActionKey
} from '@xpert-ai/server-core'
import { ProjectMembership } from '../../authorization/project.policy'
import { XPERT_PROJECT_PERMISSION } from './project-permission.decorator'
import { XpertProjectAccessService } from '../services/project-access.service'
import { t } from 'i18next'

@Injectable()
export class XpertProjectGuard implements CanActivate {
    constructor(
        private readonly accessService: XpertProjectAccessService,
        private readonly reflector: Reflector,
        @Optional() private readonly authorization?: AuthorizationService
    ) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const request = context.switchToHttp().getRequest<{ user?: IUser; params: { id: string } }>()
        const user = RequestContext.currentUser() ?? request.user
        const id = request.params.id

        const action = this.reflector.get<ActionKey>(RESOURCE_ACTION_METADATA, context.getHandler())
        const decision = getEndpointAuthorization(context)
        if (decision) {
            return (
                !!action &&
                decision.action === action &&
                decision.resource?.kind === 'project' &&
                decision.resource.projectId === id &&
                decision.grant.resourceId === id
            )
        }

        if (!user?.id || !user.tenantId) {
            throw new ForbiddenException(
                t('server-ai:Error.AuthenticatedUserRequired', { defaultValue: 'An authenticated user is required' })
            )
        }

        const permission = this.reflector.getAllAndOverride<AIPermissionsEnum>(XPERT_PROJECT_PERMISSION, [
            context.getHandler(),
            context.getClass()
        ])
        const access =
            permission === AIPermissionsEnum.XPERT_PROJECT_MANAGE
                ? await this.accessService.assertCanManage(id)
                : permission === AIPermissionsEnum.XPERT_PROJECT_EDIT
                  ? await this.accessService.assertCanEdit(id)
                  : await this.accessService.assertCanRead(id)
        if (action !== undefined) {
            if (!this.authorization) throw new ForbiddenException()
            await this.authorization.assertAllowed({
                subject: user,
                resource: { kind: 'project', projectId: id },
                action,
                context: {
                    organizationId: RequestContext.getOrganizationId() ?? null,
                    access: new ProjectMembership(user.id, access)
                }
            })
        }

        return true
    }
}

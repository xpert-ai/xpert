import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { getEndpointAuthorization } from '@xpert-ai/server-core'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { projectOverviewAction } from '../services/project-action.policy'
import { AssistantOperations } from '../../authorization/assistant-operations'
import { XPERT_PROJECT_PERMISSION } from './project-permission.decorator'
import { XpertProjectAccessService } from '../services/project-access.service'
import { t } from 'i18next'

@Injectable()
export class XpertProjectPermissionGuard implements CanActivate {
    constructor(
        private readonly reflector: Reflector,
        private readonly accessService: XpertProjectAccessService
    ) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const permission = this.reflector.getAllAndOverride<AIPermissionsEnum>(XPERT_PROJECT_PERMISSION, [
            context.getHandler(),
            context.getClass()
        ])
        const decision = getEndpointAuthorization(context)
        if (decision) {
            const { query, params } = context
                .switchToHttp()
                .getRequest<{ query?: { projectId?: unknown; xpertId?: unknown }; params?: { id?: string } }>()
            const target = decision.action === projectOverviewAction ? query?.projectId : params?.id
            if (
                decision.resource?.kind === 'assistant' &&
                decision.action === AssistantOperations.ReadProjectDirectory &&
                permission === AIPermissionsEnum.XPERT_PROJECT_VIEW &&
                decision.grant.resourceId === decision.resource.xpertId &&
                (query?.xpertId === undefined || query.xpertId === decision.resource.xpertId)
            )
                return true
            return (
                !!target &&
                decision.resource?.kind === 'project' &&
                permission === AIPermissionsEnum.XPERT_PROJECT_VIEW &&
                decision.grant.resourceId === target &&
                decision.resource.projectId === target
            )
        }
        if (!permission) {
            return true
        }

        const projectId = context.switchToHttp().getRequest<{ params?: { id?: string } }>().params?.id
        return this.assertPermission(permission, projectId)
    }

    async assertPermission(permission: AIPermissionsEnum, projectId?: string) {
        const user = RequestContext.currentUser()
        if (!user?.id || !user.tenantId) {
            throw new ForbiddenException(
                t('server-ai:Error.AuthenticatedUserRequired', { defaultValue: 'An authenticated user is required' })
            )
        }

        if (!projectId) {
            if (!RequestContext.hasPermissions([permission])) {
                throw new ForbiddenException(
                    t('server-ai:Error.ProjectPermissionRequired', {
                        defaultValue: 'Project permission is required'
                    })
                )
            }
            return true
        }

        if (permission === AIPermissionsEnum.XPERT_PROJECT_CREATE) {
            if (!RequestContext.hasPermissions([permission])) {
                throw new ForbiddenException(
                    t('server-ai:Error.ProjectPermissionRequired', {
                        defaultValue: 'Project permission is required'
                    })
                )
            }
            await this.accessService.assertCanRead(projectId)
        } else if (permission === AIPermissionsEnum.XPERT_PROJECT_MANAGE) {
            await this.accessService.assertCanManage(projectId)
        } else if (permission === AIPermissionsEnum.XPERT_PROJECT_EDIT) {
            await this.accessService.assertCanEdit(projectId)
        } else {
            await this.accessService.assertCanRead(projectId)
        }
        return true
    }
}

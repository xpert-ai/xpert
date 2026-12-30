// Bootstrap reads published presentation data only. Public access must not
// impersonate the Assistant owner or inherit management permissions.
import { ExecutionContext, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { AuthGuard } from '@nestjs/passport'
import type { Request } from 'express'
import { t } from 'i18next'
import { firstValueFrom, isObservable } from 'rxjs'
import type { Xpert } from '../xpert.entity'
import { XpertService } from '../xpert.service'
import { XpertProjectFeatureGuard } from '../../xpert-project/guards/project-feature.guard'
import { XpertProjectAccessService } from '../../xpert-project/services/project-access.service'
import { isUUID } from 'class-validator'

export interface ChatAppRequest extends Request {
    chatApp: Xpert
    publicProject?: { id: string; name: string }
}

export async function requireEnabledChatApp(xperts: XpertService, name: string) {
    const xpert = await xperts.findBySlug(name)
    if (!xpert || xpert.active === false) throw new NotFoundException(t('server-ai:Error.ChatAppNotFound'))
    if (!xpert.app?.enabled) throw new ForbiddenException(t('server-ai:Error.ChatAppDisabled'))
    return xpert
}

export async function requirePublicProject(
    xpert: Xpert,
    projectId: string,
    feature: XpertProjectFeatureGuard,
    projects: XpertProjectAccessService
) {
    const { tenantId, organizationId } = xpert
    if (
        !xpert.app.public ||
        !isUUID(projectId) ||
        !tenantId ||
        !organizationId ||
        !(await feature.isEnabled({ tenantId, organizationId }))
    )
        throw new ForbiddenException()
    const project = await projects.findPublicAssistantProject(projectId, xpert)
    if (!project) throw new ForbiddenException()
    return { id: project.id, name: project.name }
}

@Injectable()
export class ChatAppAuthGuard extends AuthGuard('jwt') {
    constructor(
        private readonly xperts: XpertService,
        private readonly projects: XpertProjectAccessService,
        private readonly projectFeature: XpertProjectFeatureGuard
    ) {
        super()
    }

    override async canActivate(context: ExecutionContext): Promise<boolean> {
        const request = context.switchToHttp().getRequest<ChatAppRequest>()
        const xpert = await requireEnabledChatApp(this.xperts, request.params.name)
        request.chatApp = xpert
        const projectId = request.params.projectId
        if (projectId !== undefined) {
            request.publicProject = await requirePublicProject(xpert, projectId, this.projectFeature, this.projects)
            return true
        }
        // Bare URLs of a display-only Assistant still require the ordinary member login.
        if (xpert.app.public && !xpert.app.publicWorkbenchOnly) return true
        const authenticated = super.canActivate(context)
        return isObservable(authenticated) ? firstValueFrom(authenticated) : authenticated
    }
}

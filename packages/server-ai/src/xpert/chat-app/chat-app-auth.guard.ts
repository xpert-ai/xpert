// Bootstrap reads published presentation data only. Public access must not
// impersonate the Assistant owner or inherit management permissions.
import { ExecutionContext, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { AuthGuard } from '@nestjs/passport'
import type { Request } from 'express'
import { t } from 'i18next'
import { firstValueFrom, isObservable } from 'rxjs'
import type { Xpert } from '../xpert.entity'
import { XpertService } from '../xpert.service'

export interface ChatAppRequest extends Request {
    chatApp: Xpert
}

@Injectable()
export class ChatAppAuthGuard extends AuthGuard('jwt') {
    constructor(private readonly xperts: XpertService) {
        super()
    }

    override async canActivate(context: ExecutionContext): Promise<boolean> {
        const request = context.switchToHttp().getRequest<ChatAppRequest>()
        const xpert = await this.xperts.findBySlug(request.params.name)
        if (!xpert || xpert.active === false) {
            throw new NotFoundException(t('server-ai:Error.ChatAppNotFound'))
        }
        if (!xpert.app?.enabled) {
            throw new ForbiddenException(t('server-ai:Error.ChatAppDisabled'))
        }

        request.chatApp = xpert
        if (xpert.app.public) return true
        const authenticated = super.canActivate(context)
        return isObservable(authenticated) ? firstValueFrom(authenticated) : authenticated
    }
}

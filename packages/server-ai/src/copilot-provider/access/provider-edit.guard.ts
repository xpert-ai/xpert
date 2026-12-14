import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common'
import { Request } from 'express'
import { isUUID } from 'class-validator'
import { assertProviderEdit } from '../../copilot/provider-access'
import { CopilotProviderService } from '../copilot-provider.service'

@Injectable()
export class ProviderEditGuard implements CanActivate {
    constructor(private readonly providers: CopilotProviderService) {}

    async canActivate(context: ExecutionContext) {
        const params = context.switchToHttp().getRequest<Request>().params
        const id = params.providerId ?? params.id
        if (typeof id !== 'string' || !isUUID(id)) return false
        const provider = await this.providers.findOne(id, { relations: ['copilot'] })
        assertProviderEdit(provider.copilot)
        return true
    }
}

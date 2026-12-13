import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common'
import type { Response } from 'express'
import { XpertService } from '../xpert.service'
import type { ChatAppRequest } from './chat-app-auth.guard'
import { ChatAppSessionRateLimitExceeded, ChatAppSessionRateLimitService } from './chat-app-session-rate-limit.service'

@Injectable()
export class ChatAppSessionGuard implements CanActivate {
    constructor(
        private readonly xperts: XpertService,
        private readonly limits: ChatAppSessionRateLimitService
    ) {}

    async canActivate(context: ExecutionContext) {
        const request = context.switchToHttp().getRequest<ChatAppRequest>()
        const response = context.switchToHttp().getResponse<Response>()
        response.setHeader('Cache-Control', 'no-store')
        try {
            await this.limits.assertIpAllowed(request.ip || request.socket.remoteAddress || 'unknown')
            const xpert = await this.xperts.findPublicChatAppXpert(request.params.identifier)
            // Use the resolved identity so slug and UUID requests share a bucket.
            await this.limits.assertAssistantAllowed(xpert.tenantId, xpert.id)
            request.chatApp = xpert
            return true
        } catch (error) {
            if (error instanceof ChatAppSessionRateLimitExceeded) {
                response.setHeader('Retry-After', String(error.retryAfterSeconds))
            }
            throw error
        }
    }
}

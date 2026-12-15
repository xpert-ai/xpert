import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { UserType } from '@xpert-ai/contracts'
import { SecretTokenService, UserService } from '@xpert-ai/server-core'
import { randomBytes } from 'node:crypto'
import type { Request, Response } from 'express'
import { PublicSessionRateLimitExceeded, PublicSessionRateLimitService } from './public-session-rate-limit.service'
import { publicSessionPolicies, type PublicSessionKind } from './public-session.policy'

// Resource adapters resolve publication and supply visitor identity, never caller-selected permissions.
type PublishedTarget = {
    id: string
    tenantId: string
    organizationId: string | null
    visitor(): { thirdPartyId: string; username: string }
}

type SessionSource = {
    kind: PublicSessionKind
    expiresAfter?: unknown
    resolve(): Promise<PublishedTarget | null>
}

@Injectable()
export class PublicSessionService {
    constructor(
        private readonly users: UserService,
        private readonly tokens: SecretTokenService,
        private readonly limits: PublicSessionRateLimitService
    ) {}

    async issue(request: Request, response: Response, source: SessionSource) {
        response.setHeader('Cache-Control', 'no-store')
        if (!Object.hasOwn(publicSessionPolicies, source.kind)) throw new ForbiddenException()
        const policy = publicSessionPolicies[source.kind]
        const target = await this.resolveTarget(request, response, source)
        const { id, tenantId, organizationId } = target
        const visitor = await this.users.ensureCommunicationUser({ ...target.visitor(), tenantId })
        if (
            !visitor?.id ||
            visitor.tenantId !== tenantId ||
            visitor.type !== UserType.COMMUNICATION ||
            visitor.isActive === false
        )
            throw new ForbiddenException()

        const expiresAfter = policy.lifetime(source.expiresAfter)
        const validUntil = new Date(Date.now() + 1000 * expiresAfter)
        const token = 'cs-x-' + randomBytes(32).toString('hex')
        await this.tokens.createHashed({
            entityId: id,
            tenantId,
            organizationId,
            createdById: visitor.id,
            type: policy.binding,
            token,
            validUntil
        })
        return {
            credential: { client_secret: token, expires_at: validUntil },
            id,
            organizationId,
            expiresAfter
        }
    }

    private async resolveTarget(request: Request, response: Response, source: SessionSource) {
        try {
            await this.limits.assertIpAllowed(request.ip || request.socket.remoteAddress || 'unknown', source.kind)
            const target = await source.resolve()
            if (
                !target?.id ||
                !target.tenantId ||
                (publicSessionPolicies[source.kind].organizationRequired && !target.organizationId)
            )
                throw new NotFoundException()
            // Resolve aliases before charging the resource bucket. Never create a visitor before both limits pass.
            await this.limits.assertResourceAllowed(source.kind, target.tenantId, target.id)
            return target
        } catch (error) {
            if (error instanceof PublicSessionRateLimitExceeded)
                response.setHeader('Retry-After', String(error.retryAfterSeconds))
            throw error
        }
    }
}

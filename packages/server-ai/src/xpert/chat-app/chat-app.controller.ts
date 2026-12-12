// Keep public bootstrap separate from XpertController's authoring permissions.
// Sessions bind only a published Assistant and a distinct anonymous visitor;
// client-supplied Project, conversation and draft references confer no access.
import { Body, Controller, Get, Post, Req, Res, UseGuards } from '@nestjs/common'
import { SecretTokenBindingType } from '@xpert-ai/contracts'
import { Public, SecretTokenService, UserService } from '@xpert-ai/server-core'
import { randomBytes } from 'crypto'
import type { Request, Response } from 'express'
import { v4 as uuidv4 } from 'uuid'
import { ChatAppAuthGuard, type ChatAppRequest } from './chat-app-auth.guard'
import { ChatAppSessionGuard } from './chat-app-session.guard'

@Controller()
export class ChatAppController {
    constructor(
        private readonly users: UserService,
        private readonly tokens: SecretTokenService
    ) {}

    @Public()
    @UseGuards(ChatAppAuthGuard)
    @Get(':name/app')
    getChatApp(@Req() request: ChatAppRequest) {
        const xpert = request.chatApp
        // Explicit presentation projection: never serialize the authoring entity.
        return {
            id: xpert.id,
            slug: xpert.slug,
            name: xpert.name,
            title: xpert.title,
            titleCN: xpert.titleCN,
            description: xpert.description,
            avatar: xpert.avatar,
            organizationId: xpert.organizationId,
            starters: xpert.starters,
            features: { opener: xpert.features?.opener },
            app: { enabled: xpert.app.enabled, public: xpert.app.public }
        }
    }

    @Public()
    @UseGuards(ChatAppSessionGuard)
    @Post(':identifier/chatkit-session')
    async createPublicChatkitSession(
        @Body() body: { expires_after?: number; currentClientSecret?: string },
        @Req() request: ChatAppRequest,
        @Res({ passthrough: true }) response: Response
    ) {
        const xpert = request.chatApp
        const anonymousId = getOrSetAnonymousId(request, response)
        const visitor = await this.users.ensureCommunicationUser({
            tenantId: xpert.tenantId,
            thirdPartyId: `public-xpert:${xpert.id}:anonymous:${anonymousId}`,
            username: `${xpert.slug || xpert.id}:${anonymousId}`
        })
        const token = `cs-x-${randomBytes(32).toString('hex')}`
        const expiresAfter = normalizeExpiresAfter(body?.expires_after)
        const validUntil = new Date(Date.now() + 1000 * expiresAfter)
        await this.tokens.createHashed({
            entityId: xpert.id,
            type: SecretTokenBindingType.PUBLIC_XPERT,
            tenantId: xpert.tenantId,
            organizationId: xpert.organizationId ?? null,
            createdById: visitor.id,
            token,
            validUntil
        })
        return {
            client_secret: token,
            expires_at: validUntil,
            expires_after: expiresAfter,
            xpertId: xpert.id,
            assistantId: xpert.id,
            organizationId: xpert.organizationId ?? null
        }
    }
}

function getOrSetAnonymousId(request: Request, response: Response) {
    const existing: unknown = request.cookies?.['anonymous.id']
    if (typeof existing === 'string' && existing.trim()) return existing.trim()

    const anonymousId = uuidv4()
    const forwardedProto = request.headers['x-forwarded-proto']
    const secure = Boolean(
        request.secure ||
        forwardedProto === 'https' ||
        (Array.isArray(forwardedProto) && forwardedProto.includes('https'))
    )
    response.cookie('anonymous.id', anonymousId, {
        httpOnly: true,
        maxAge: 365 * 24 * 60 * 60 * 1000,
        sameSite: secure ? 'none' : 'lax',
        secure
    })
    return anonymousId
}

function normalizeExpiresAfter(value: unknown) {
    const parsed = typeof value === 'number' ? value : Number(value)
    return !Number.isFinite(parsed) || parsed <= 0 ? 600 : Math.min(Math.floor(parsed), 3600)
}

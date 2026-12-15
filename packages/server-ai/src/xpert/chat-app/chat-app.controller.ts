// Keep public bootstrap separate from XpertController's authoring permissions.
// Sessions bind only a published Assistant and a distinct anonymous visitor;
// client-supplied Project, conversation and draft references confer no access.
import { Body, Controller, Get, Post, Req, Res, UseGuards } from '@nestjs/common'
import { Public } from '@xpert-ai/server-core'
import { PublicSessionService } from '../../authorization/public-session/public-session.service'
import type { Request, Response } from 'express'
import { v4 as uuidv4 } from 'uuid'
import { ChatAppAuthGuard, type ChatAppRequest } from './chat-app-auth.guard'
import { XpertService } from '../xpert.service'

@Controller()
export class ChatAppController {
    constructor(
        private readonly xperts: XpertService,
        private readonly sessions: PublicSessionService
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
    @Post(':identifier/chatkit-session')
    async createPublicChatkitSession(
        @Body() body: { expires_after?: number; currentClientSecret?: string },
        @Req() request: Request,
        @Res({ passthrough: true }) response: Response
    ) {
        const session = await this.sessions.issue(request, response, {
            kind: 'assistant',
            expiresAfter: body?.expires_after,
            resolve: async () => {
                const xpert = await this.xperts.findPublicChatAppXpert(request.params.identifier)
                return {
                    id: xpert.id,
                    tenantId: xpert.tenantId,
                    organizationId: xpert.organizationId ?? null,
                    visitor() {
                        const anonymousId = getOrSetAnonymousId(request, response)
                        return {
                            thirdPartyId: `public-xpert:${xpert.id}:anonymous:${anonymousId}`,
                            username: `${xpert.slug || xpert.id}:${anonymousId}`
                        }
                    }
                }
            }
        })
        return {
            ...session.credential,
            expires_after: session.expiresAfter,
            xpertId: session.id,
            assistantId: session.id,
            organizationId: session.organizationId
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

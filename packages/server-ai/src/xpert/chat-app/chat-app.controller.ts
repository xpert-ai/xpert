// Keep public bootstrap separate from XpertController's authoring permissions.
// Sessions bind only a published Assistant and a distinct anonymous visitor;
// client-supplied Project, conversation and draft references confer no access.
import { Body, Controller, ForbiddenException, Get, Post, Req, Res, UseGuards } from '@nestjs/common'
import { Public } from '@xpert-ai/server-core'
import { PublicSessionService } from '../../authorization/public-session/public-session.service'
import type { Request, Response } from 'express'
import { v4 as uuidv4 } from 'uuid'
import {
    ChatAppAuthGuard,
    requireEnabledChatApp,
    requirePublicProject,
    type ChatAppRequest
} from './chat-app-auth.guard'
import { XpertProjectFeatureGuard } from '../../xpert-project/guards/project-feature.guard'
import { XpertProjectAccessService } from '../../xpert-project/services/project-access.service'
import { XpertService } from '../xpert.service'

@Controller()
export class ChatAppController {
    constructor(
        private readonly xperts: XpertService,
        private readonly sessions: PublicSessionService,
        private readonly projectFeature: XpertProjectFeatureGuard,
        private readonly projects: XpertProjectAccessService
    ) {}

    @Public()
    @UseGuards(ChatAppAuthGuard)
    @Get([':name/app', ':name/app/p/:projectId'])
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
            ...(request.publicProject
                ? { publicProject: request.publicProject }
                : { starters: xpert.starters, features: { opener: xpert.features?.opener } }),
            app: {
                enabled: xpert.app.enabled,
                public: xpert.app.public,
                publicWorkbenchOnly: xpert.app.publicWorkbenchOnly
            }
        }
    }

    @Public()
    @Post(':name/chatkit-session/p/:projectId')
    async createPublicWorkbenchSession(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
        const session = await this.sessions.issue(request, response, {
            kind: 'assistant',
            // Session issuance charges the IP bucket before looking up any public resource.
            resolve: async () => {
                const xpert = await requireEnabledChatApp(this.xperts, request.params.name)
                const project = await requirePublicProject(
                    xpert,
                    request.params.projectId,
                    this.projectFeature,
                    this.projects
                )
                return {
                    id: xpert.id,
                    tenantId: xpert.tenantId,
                    organizationId: xpert.organizationId,
                    workbench: { projectId: project.id },
                    visitor() {
                        const visitorId = getOrSetAnonymousId(request, response)
                        return {
                            thirdPartyId: `public-workbench:${xpert.id}:${visitorId}`,
                            username: `workbench:${xpert.id}:${visitorId}`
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
            organizationId: session.organizationId,
            publicProjectId: session.publicProjectId,
            readOnly: true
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
                if (xpert.app?.publicWorkbenchOnly) throw new ForbiddenException()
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

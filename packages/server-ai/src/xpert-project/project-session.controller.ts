import { BadRequestException, Body, Controller, Header, Param, ParseUUIDPipe, Post, Req, Res } from '@nestjs/common'
import { Public, ZodValidationPipe } from '@xpert-ai/server-core'
import type { Request, Response } from 'express'
import { z } from 'zod/v3'
import { PublicSessionService } from '../authorization/public-session/public-session.service'
import { XpertProjectAccessService } from './services/project-access.service'

/** Bootstrap only. Project content is fetched through the normal authorized endpoints. */
@Controller()
export class ProjectSessionController {
    constructor(
        private readonly access: XpertProjectAccessService,
        private readonly sessions: PublicSessionService
    ) {}

    @Public()
    @Post(':id/session')
    @Header('Cache-Control', 'no-store')
    async session(
        @Param('id', ParseUUIDPipe) id: string,
        @Body(new ZodValidationPipe(z.object({}).strict().optional(), () => new BadRequestException())) _body: object,
        @Req() request: Request,
        @Res({ passthrough: true }) response: Response
    ) {
        const session = await this.sessions.issue(request, response, {
            kind: 'project',
            resolve: async () => {
                const project = await this.access.findPublicProject(id)
                if (!project || project.projectId !== id) return null
                const { projectId, tenantId, organizationId } = project
                return {
                    id: projectId,
                    tenantId,
                    organizationId,
                    visitor: () => ({
                        thirdPartyId: 'public-project:' + projectId,
                        username: 'public-project-' + projectId
                    })
                }
            }
        })
        return session.credential
    }
}

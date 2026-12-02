import { Body, Controller, Get, Header, Headers, Param, Post, Query } from '@nestjs/common'
import { Permissions, Public, ZodValidationPipe } from '@xpert-ai/server-core'
import { AIPermissionsEnum, ARTIFACT_TOKEN_HEADER } from '@xpert-ai/contracts'
import { ArtifactTokenSharesService } from './artifact-token-shares.service'
import {
    tokenShareCreateSchema,
    tokenShareInspectSchema,
    tokenShareRevokeSchema,
    tokenShareInvalid,
    type TokenShareCreate
} from './artifact-token-share.schema'
import {
    artifactPresentationQuerySchema,
    artifactPresentationSlugSchema,
    type ArtifactPresentationQueryInput
} from '../presentation/artifact-presentation.schema'

/** Normal login management and bearer-only viewing are deliberately separate routes. */
@Controller('artifacts/token-shares')
@Permissions(AIPermissionsEnum.CHAT_VIEW)
export class ArtifactTokenSharesController {
    constructor(private readonly service: ArtifactTokenSharesService) {}
    @Get()
    @Header('Cache-Control', 'private, no-store')
    inspect(
        @Query(new ZodValidationPipe(tokenShareInspectSchema, tokenShareInvalid))
        input: {
            artifactId: string
            versionId: string
        }
    ) {
        return this.service.inspect(input.artifactId, input.versionId)
    }
    @Post()
    @Header('Cache-Control', 'private, no-store')
    create(@Body(new ZodValidationPipe(tokenShareCreateSchema, tokenShareInvalid)) input: TokenShareCreate) {
        return this.service.create(input)
    }
    @Post('revoke')
    @Header('Cache-Control', 'private, no-store')
    revoke(
        @Body(new ZodValidationPipe(tokenShareRevokeSchema, tokenShareInvalid))
        input: {
            artifactId: string
            expectedLinkId: string
        }
    ) {
        return this.service.revoke(input.artifactId, input.expectedLinkId)
    }
}

@Controller('artifacts/token-view/:slug')
export class ArtifactTokenViewController {
    constructor(private readonly service: ArtifactTokenSharesService) {}
    @Public()
    @Get()
    @Header('Cache-Control', 'private, no-store')
    @Header('Referrer-Policy', 'no-referrer')
    @Header('X-Robots-Tag', 'noindex, nofollow, noarchive')
    read(
        @Param('slug', new ZodValidationPipe(artifactPresentationSlugSchema, tokenShareInvalid)) slug: string,
        @Headers(ARTIFACT_TOKEN_HEADER) token?: string
    ) {
        return this.service.read(slug, token)
    }
    @Public()
    @Post('query')
    @Header('Cache-Control', 'private, no-store')
    @Header('Referrer-Policy', 'no-referrer')
    query(
        @Param('slug', new ZodValidationPipe(artifactPresentationSlugSchema, tokenShareInvalid)) slug: string,
        @Body(new ZodValidationPipe(artifactPresentationQuerySchema, tokenShareInvalid))
        input: ArtifactPresentationQueryInput,
        @Headers(ARTIFACT_TOKEN_HEADER) token?: string
    ) {
        return this.service.query(slug, token, input)
    }
}

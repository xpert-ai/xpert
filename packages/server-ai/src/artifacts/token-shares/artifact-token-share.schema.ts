import { z } from 'zod/v3'
import { BadRequestException, NotFoundException } from '@nestjs/common'
import { t } from 'i18next'

const identity = { artifactId: z.string().uuid(), versionId: z.string().uuid() }
export const tokenShareInspectSchema = z.object(identity).strict()
export const tokenShareCreateSchema = z
    .object({
        ...identity,
        expiresAt: z.string().datetime({ offset: true }).nullable(),
        expectedLinkId: z.string().uuid().nullable(),
        confirmed: z.literal(true)
    })
    .strict()
export const tokenShareRevokeSchema = z
    .object({ artifactId: z.string().uuid(), expectedLinkId: z.string().uuid() })
    .strict()
export type TokenShareCreate = z.infer<typeof tokenShareCreateSchema>
export const tokenShareConsentSchema = z
    .object({
        tokenShare: z
            .object({
                schemaVersion: z.literal(1),
                issuerId: z.string().uuid(),
                contentHash: z.string().regex(/^[a-f0-9]{64}$/),
                bindingsHash: z.string().regex(/^[a-f0-9]{64}$/),
                operations: z.array(z.string().min(1).max(80)).min(1).max(16)
            })
            .strict()
    })
    .strict()
export const tokenShareInvalid = () => new BadRequestException(t('server-ai:Error.ArtifactTokenShareInvalid'))
export const tokenShareUnavailable = () => new NotFoundException(t('server-ai:Error.ArtifactTokenShareUnavailable'))

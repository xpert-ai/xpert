// Recipient discovery and access use persisted organization membership, never a client-supplied org claim.
import { ForbiddenException, BadRequestException } from '@nestjs/common'
import type { ArtifactShareRecipientsInput, ArtifactShareRecipientsResult } from '@xpert-ai/plugin-sdk'
import type { UserOrganizationService } from '@xpert-ai/server-core'
import { ILike, In } from 'typeorm'
import { z } from 'zod/v3'
import { t } from 'i18next'
import type { ArtifactPersistence } from './artifact-persistence'
import type { ArtifactAccessPrincipal, ArtifactsRuntimeScope } from './artifact-service.types'
import type { ArtifactLink } from './entities'
import { sameTenant } from './artifact-utils'

const inputSchema = z
    .object({
        artifactId: z.string().uuid(),
        search: z.string().trim().max(100).default(''),
        userIds: z.array(z.string().uuid()).min(1).max(50).optional(),
        offset: z.number().int().min(0).max(100000).default(0),
        limit: z.number().int().min(1).max(50).default(20)
    })
    .strict()

export async function listArtifactShareRecipients(
    persistence: ArtifactPersistence,
    memberships: UserOrganizationService | undefined,
    input: ArtifactShareRecipientsInput,
    defaults: ArtifactsRuntimeScope
): Promise<ArtifactShareRecipientsResult> {
    const parsed = inputSchema.safeParse(input)
    if (!parsed.success) throw new BadRequestException(t('server-ai:Error.ArtifactShareRecipientsInvalid'))
    const { artifactId, search, userIds, offset, limit } = parsed.data
    const artifact = await persistence.resolveScopedArtifact(artifactId, defaults, false, 'manage')
    if (!artifact.organizationId || !memberships) throw new ForbiddenException(t('server-ai:Error.ContentAccessDenied'))
    const base = {
        tenantId: artifact.tenantId,
        organizationId: artifact.organizationId,
        isActive: true,
        ...(userIds ? { userId: In(userIds) } : {})
    }
    const pattern = ILike(`%${search.replace(/[\\%_]/g, '\\$&')}%`)
    const result = await memberships.findAll({
        where: search
            ? ['email', 'firstName', 'lastName'].map((field) => ({ ...base, user: { [field]: pattern } }))
            : base,
        relations: { user: true },
        select: { id: true, userId: true, user: { id: true, firstName: true, lastName: true, email: true } },
        order: { userId: 'ASC' },
        skip: offset,
        take: limit
    })
    // Recheck management after an asynchronous directory read before returning personal data.
    await persistence.resolveScopedArtifact(artifactId, defaults, false, 'manage')
    return {
        items: result.items.flatMap((item) =>
            item.user?.id === item.userId
                ? [
                      {
                          userId: item.userId,
                          name:
                              [item.user.firstName, item.user.lastName].filter(Boolean).join(' ') ||
                              item.user.email ||
                              item.userId,
                          email: item.user.email ?? ''
                      }
                  ]
                : []
        ),
        nextOffset: offset + limit < result.total ? offset + limit : null
    }
}

export async function hasArtifactOrganizationAccess(
    memberships: UserOrganizationService | undefined,
    link: ArtifactLink,
    principal?: ArtifactAccessPrincipal | null
) {
    if (!sameTenant(link, principal) || !principal?.userId || !link.organizationId) return false
    const membership = await memberships?.findMembershipByUserAndOrganization({
        organizationId: link.organizationId,
        tenantId: link.tenantId,
        userId: principal.userId
    })
    return Boolean(membership?.isActive)
}

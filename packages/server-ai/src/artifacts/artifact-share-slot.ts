import { ConflictException } from '@nestjs/common'
import type { ArtifactLinkRecord, ArtifactShareInput, EnsureArtifactShareResult } from '@xpert-ai/plugin-sdk'
import type { Artifact, ArtifactLink } from './entities'
import type { ArtifactRepositories } from './artifact-service.types'
import type { ArtifactPersistence } from './artifact-persistence'
import type { ArtifactLinkPresentation } from './artifact-link-presentation'
import { isExpired, linkMatchesShare, normalizeRequiredString, normalizeVersionMode } from './artifact-utils'
import { assertActiveLink, assertSnapshotVersion } from './public-snapshots/policy'

/** Serialize changes to the active share slot. Never revoke the previous link outside the replacement transaction. */
export async function replaceShare(
    persistence: ArtifactPersistence,
    presentation: ArtifactLinkPresentation,
    artifact: Artifact,
    input: ArtifactShareInput,
    snapshot: boolean,
    actorId: string,
    create: (locked: Artifact, repositories: ArtifactRepositories) => Promise<ArtifactLinkRecord>
): Promise<EnsureArtifactShareResult> {
    const shareKey = normalizeRequiredString(input.shareKey, 'shareKey')
    let replaced: ArtifactLink | undefined
    const result = await persistence.withLockedArtifact<EnsureArtifactShareResult>(
        artifact,
        async (locked, repositories) => {
            const artifactId = normalizeRequiredString(locked.id, 'artifact.id')
            const mode = normalizeVersionMode(input.versionMode, input.artifactVersionId)
            const version = await persistence.resolveRequestedVersionFromRepository(
                locked,
                mode,
                input.artifactVersionId,
                repositories.version
            )
            if (snapshot) assertSnapshotVersion(locked, version)
            const current = await repositories.link.findOne({
                where: { artifactId, shareKey, status: 'active' },
                relations: ['artifact']
            })
            if (current && isExpired(current)) {
                current.status = 'expired'
                await repositories.link.save(current)
            }
            const active = current?.status === 'active' ? current : null
            assertActiveLink(input.expectedActiveLinkId, active)
            if (active && linkMatchesShare(active, input, mode, version)) {
                const url = presentation.buildPublicUrl(active.slug, undefined, locked)
                if (active.publicUrl !== url) {
                    active.publicUrl = url
                    await repositories.link.save(active)
                }
                return { link: presentation.serializeLink(active, undefined, locked, version), outcome: 'reused' }
            }
            // An old request retried after revocation must not resurrect a publication.
            if (
                snapshot &&
                (await repositories.link.findOne({ where: { artifactId, shareKey, artifactVersionId: version.id } }))
            )
                throw new ConflictException('ARTIFACT_SNAPSHOT_ALREADY_PUBLISHED')
            if (active) replaced = await revokeLocked(repositories, active)
            const link = await create(locked, repositories)
            return {
                link,
                outcome: active ? 'replaced' : 'created',
                ...(active ? { replacedLinkId: active.id } : {})
            }
        }
    )
    if (replaced) await persistence.recordAccessLog(replaced, 'revoked', { statusCode: 200, principalUserId: actorId })
    return result
}

async function revokeLocked(repositories: ArtifactRepositories, link: ArtifactLink) {
    link.status = 'revoked'
    link.revokedAt = new Date()
    return repositories.link.save(link)
}

export async function revokeSnapshot(persistence: ArtifactPersistence, link: ArtifactLink, actorId: string) {
    const revoked = await persistence.withLockedArtifact(link.artifact, async (artifact, repositories) => {
        const active = await repositories.link.findOne({
            where: { artifactId: artifact.id, shareKey: link.shareKey, status: 'active' }
        })
        assertActiveLink(link.id, active)
        return revokeLocked(repositories, active)
    })
    await persistence.recordAccessLog(revoked, 'revoked', { statusCode: 200, principalUserId: actorId })
    return revoked
}

import { ConflictException, ForbiddenException } from '@nestjs/common'
import type { ArtifactShareInput, WorkspacePortableFileReference } from '@xpert-ai/plugin-sdk'
import type { DataSource } from 'typeorm'
import { Not } from 'typeorm'
import { XpertProject } from '../../xpert-project/entities/project.entity'
import { artifactContentIdentity } from '../artifact-content-storage'
import type { Artifact, ArtifactLink, ArtifactVersion } from '../entities'

export function assertActiveLink(expected: string | null | undefined, link: ArtifactLink | null) {
    if (expected !== undefined && expected !== (link?.id ?? null)) throw new ConflictException('ARTIFACT_SHARE_CHANGED')
}

export function assertSnapshotRequest(input: ArtifactShareInput) {
    if (
        input.expectedActiveLinkId === undefined ||
        input.versionMode !== 'version' ||
        !input.artifactVersionId ||
        input.access.mode !== 'public_link' ||
        input.access.userConfirmedPublicLink !== true ||
        input.access.publicLinkAuthorization ||
        input.presentation?.disposition !== 'inline' ||
        input.presentation.allowDownload !== false
    )
        throw new ForbiddenException('ARTIFACT_SNAPSHOT_POLICY')
}

// Only canonical ArtifactContent objects may cross this boundary, never arbitrary Project paths.
export function assertSnapshotContent(artifact: Artifact, ref: WorkspacePortableFileReference, sha256?: string) {
    const key = artifactContentIdentity(ref.filePath)
    if (
        !key ||
        !artifact.projectId ||
        artifact.userId ||
        !artifact.authorizationProviderKey ||
        key[1] !== artifact.id ||
        (sha256 !== undefined && key[2] !== sha256) ||
        ref.catalog !== 'projects' ||
        ref.scopeId !== artifact.projectId ||
        ref.projectId !== artifact.projectId ||
        ref.tenantId !== artifact.tenantId ||
        ref.organizationId !== artifact.organizationId ||
        ref.userId
    )
        throw new ForbiddenException('ARTIFACT_SNAPSHOT_CONTENT')
}

export function assertSnapshotVersion(artifact: Artifact, version: ArtifactVersion) {
    if (
        artifact.status !== 'active' ||
        artifact.kind !== 'image' ||
        !version.sha256 ||
        version.status !== 'active' ||
        version.artifactId !== artifact.id ||
        version.mimeType !== 'image/png'
    )
        throw new ForbiddenException('ARTIFACT_SNAPSHOT_VERSION')
    assertSnapshotContent(artifact, version.workspaceFileRef, version.sha256)
}

// Only called for a persisted link after type policies (including live source availability) have passed.
export async function assertSnapshotAudience(db: DataSource, artifact: Artifact, link: ArtifactLink, shareKey: string) {
    if (
        !artifact.projectId ||
        !artifact.tenantId ||
        !artifact.organizationId ||
        artifact.userId ||
        !artifact.authorizationProviderKey ||
        !artifact.typeBinding ||
        artifact.pluginName !== artifact.typeBinding.pluginName ||
        artifact.resourceType !== artifact.typeBinding.resourceType ||
        !shareKey ||
        link.shareKey !== shareKey ||
        !link.artifactVersionId ||
        link.artifactId !== artifact.id ||
        link.projectId !== artifact.projectId ||
        link.userId ||
        link.tenantId !== artifact.tenantId ||
        link.organizationId !== artifact.organizationId ||
        link.status !== 'active' ||
        link.versionMode !== 'version' ||
        link.accessMode !== 'public_link' ||
        link.allowDownload !== false ||
        link.disposition !== 'inline' ||
        !(await db.getRepository(XpertProject).existsBy({
            id: artifact.projectId,
            tenantId: artifact.tenantId,
            organizationId: artifact.organizationId,
            status: Not('archived')
        }))
    )
        throw new ForbiddenException('ARTIFACT_SNAPSHOT_UNAVAILABLE')
}

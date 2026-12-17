import { ConflictException, ForbiddenException } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import { Artifact, ArtifactLink, ArtifactVersion } from '../entities'
import { ArtifactContentAccess } from '../artifact-content-access'
import { configuredArtifactPolicies } from '../testing/source-policies'
import { assertActiveLink, assertSnapshotAudience, assertSnapshotRequest, assertSnapshotVersion } from './policy'

const source = { resourceType: 'snapshot', pluginName: 'example' }
const scope = { projectId: randomUUID(), tenantId: randomUUID(), organizationId: randomUUID(), userId: null }
const policy = configuredArtifactPolicies([
    {
        source,
        policy: {
            definition: {
                presentation: { mode: 'file' },
                kinds: ['image'],
                content: { mimeTypes: ['image/png'], maxBytes: 1000 },
                collection: { allowCopy: false },
                sharing: {
                    projectAccess: 'public-snapshot',
                    shareKey: 'snapshot',
                    accessModes: ['public_link'],
                    versionModes: ['version'],
                    allowDownload: false,
                    mutableLinks: false,
                    descriptor: false
                }
            },
            authorize: async () => {},
            validateContent: () => {}
        }
    }
])
const identity = { ...scope, ...source, resourceId: randomUUID() }
const artifact = Object.assign(new Artifact(), identity, {
    id: randomUUID(),
    authorizationProviderKey: 'boards',
    kind: 'image',
    status: 'active',
    typeBinding: policy.bind(identity, source, 'image')
})
const link = Object.assign(new ArtifactLink(), scope, {
    id: randomUUID(),
    artifactId: artifact.id,
    status: 'active',
    shareKey: 'snapshot',
    disposition: 'inline',
    versionMode: 'version',
    artifactVersionId: randomUUID(),
    accessMode: 'public_link',
    allowDownload: false
})

it('restricts management including preparation and link lookup to project managers', async () => {
    const projects = {
        assertManage: jest.fn(async () => {
            throw new ForbiddenException()
        })
    }
    const access = new ArtifactContentAccess({} as never, projects as never, policy)
    for (const operation of ['write', 'read', 'manage'] as const) {
        await expect(access.assert(artifact, { ...scope, userId: 'editor' }, operation)).rejects.toThrow(
            ForbiddenException
        )
    }
    expect(projects.assertManage).toHaveBeenCalledTimes(3)
    expect(() => policy.assertLinkUpdate(artifact)).toThrow()
    expect(() => policy.assertDescriptor(artifact)).toThrow()
    await expect(policy.assertPublication(artifact, undefined, { mode: 'public_link' })).rejects.toThrow()
})

it('does not delegate source, project or non-snapshot access to a link visitor', async () => {
    const existsBy = jest.fn(async () => true)
    const db = { getRepository: () => ({ existsBy }) }
    const check = (patch: Partial<ArtifactLink>) =>
        assertSnapshotAudience(db as never, artifact, { ...link, ...patch }, 'snapshot')
    await check({})
    for (const patch of [
        { projectId: 'another' },
        { tenantId: 'another' },
        { organizationId: 'another' },
        { artifactId: 'other' },
        { shareKey: 'foreign' },
        { artifactVersionId: null },
        { userId: 'owner' },
        { allowDownload: true },
        { status: 'revoked' },
        { versionMode: 'latest' },
        { accessMode: 'signed_preview' }
    ] as const)
        await expect(check(patch)).rejects.toThrow(ForbiddenException)
    existsBy.mockResolvedValue(false)
    await expect(check({})).rejects.toThrow(ForbiddenException)
})

it('requires the exact protected content, hash and PNG type for a published version', () => {
    const sha256 = 'a'.repeat(64)
    const filePath = `.apps/artifact_content/${artifact.id}/${sha256}`
    const version = Object.assign(new ArtifactVersion(), {
        id: link.artifactVersionId,
        artifactId: artifact.id,
        sha256,
        status: 'active',
        mimeType: 'image/png',
        workspaceFileRef: { ...scope, filePath, workspacePath: filePath, catalog: 'projects', scopeId: scope.projectId }
    })
    assertSnapshotVersion(artifact, version)
    for (const patch of [{ mimeType: 'text/html' }, { sha256: 'b'.repeat(64) }, { artifactId: 'other' }])
        expect(() => assertSnapshotVersion(artifact, Object.assign(new ArtifactVersion(), version, patch))).toThrow()
    version.workspaceFileRef.filePath = 'files/private.png'
    expect(() => assertSnapshotVersion(artifact, version)).toThrow()
})

it('requires explicit confirmation and guards both empty and occupied slots', () => {
    const request = {
        artifactId: artifact.id,
        artifactVersionId: link.artifactVersionId,
        shareKey: 'snapshot',
        versionMode: 'version',
        access: { mode: 'public_link', userConfirmedPublicLink: true },
        presentation: { disposition: 'inline', allowDownload: false }
    } as const
    expect(() => assertSnapshotRequest(request)).toThrow()
    assertSnapshotRequest({ ...request, expectedActiveLinkId: null })
    expect(() =>
        assertSnapshotRequest({
            ...request,
            expectedActiveLinkId: null,
            access: { mode: 'public_link', publicLinkAuthorization: 'application_policy' }
        })
    ).toThrow()
    assertActiveLink(undefined, link)
    assertActiveLink(null, null)
    assertActiveLink(link.id, link)
    expect(() => assertActiveLink(null, link)).toThrow(ConflictException)
    expect(() => assertActiveLink(link.id, null)).toThrow(ConflictException)
    expect(() => assertActiveLink('other', link)).toThrow(ConflictException)
})

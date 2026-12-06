// Bearer access authorizes one immutable version, never a platform account.
// Persist only a secret digest and explicit source-query consent. Revalidate both
// consent and the issuer's fresh ordinary identity before releasing any result.
import { ConflictException, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { CommandBus } from '@nestjs/cqrs'
import { DataSource, Repository } from 'typeorm'
import { randomBytes } from 'node:crypto'
import { ArtifactTokenBudget } from './artifact-token-budget'
import { getConfig } from '@xpert-ai/server-config'
import {
    AnalyticsRuntimeService,
    ResolveExecutionIdentityCommand,
    runWithExecutionIdentity
} from '@xpert-ai/server-core'
import { ArtifactPresentationRegistry, RequestContext, type ArtifactPresentationContext } from '@xpert-ai/plugin-sdk'
import type {
    ArtifactPresentation,
    ArtifactPresentationQuery,
    ArtifactTokenShare,
    ArtifactTokenShareInspection
} from '@xpert-ai/contracts'
import { Artifact, ArtifactLink, ArtifactAccessLog } from '../entities'
import { ArtifactsService } from '../artifacts.service'
import { ArtifactContentAccess } from '../artifact-content-access'
import { ArtifactTypesService } from '../types/artifact-types.service'
import { resolveArtifactPresentation } from '../presentation/artifact-presentation-provider'
import { resolveArtifactAnalytics } from '../analysis/artifact-analytics'
import { digestString, safeEqualString, isExpired } from '../artifact-utils'
import {
    tokenShareConsentSchema,
    tokenShareInvalid,
    tokenShareUnavailable,
    type TokenShareCreate
} from './artifact-token-share.schema'

const SHARE_KEY = 'platform-token-query'
const tokenPattern = /^[A-Za-z0-9_-]{43}$/
type Authorized = Awaited<ReturnType<ArtifactTokenSharesService['authorizeVersion']>>

@Injectable()
export class ArtifactTokenSharesService {
    private readonly budget = new ArtifactTokenBudget()
    constructor(
        @InjectRepository(ArtifactLink) private readonly links: Repository<ArtifactLink>,
        @InjectRepository(ArtifactAccessLog) private readonly logs: Repository<ArtifactAccessLog>,
        private readonly db: DataSource,
        private readonly artifacts: ArtifactsService,
        private readonly access: ArtifactContentAccess,
        private readonly types: ArtifactTypesService,
        private readonly presentations: ArtifactPresentationRegistry,
        private readonly analytics: AnalyticsRuntimeService,
        private readonly commands: CommandBus
    ) {}

    private actor() {
        const tenantId = RequestContext.currentTenantId(),
            organizationId = RequestContext.getOrganizationId(),
            userId = RequestContext.currentUserId()
        if (!tenantId || !organizationId || !userId) throw tokenShareUnavailable()
        return { tenantId, organizationId, userId }
    }

    async authorizeVersion(artifactId: string, versionId: string) {
        const actor = this.actor()
        const resolved = await this.artifacts.resolveForManagementAccess({ artifactId, artifactVersionId: versionId })
        await this.access.assert(resolved.artifact, actor, 'manage')
        const definition = this.types.provider(resolved.artifact).definition
        if (!definition.tokenSharing || !resolved.version.sha256) throw tokenShareUnavailable()
        const context: ArtifactPresentationContext = {
            actor,
            artifact: resolved.artifact,
            version: resolved.version,
            content: resolved.buffer
        }
        const { provider, presentation } = resolveArtifactPresentation(this.presentations, this.types, context)
        const operations = definition.tokenSharing.queryOperations.filter((operation) =>
            provider.operations.includes(operation)
        )
        if (!operations.length) throw tokenShareUnavailable()
        const analytics = await resolveArtifactAnalytics(this.types, context)
        if (!analytics.entries.length) throw tokenShareUnavailable()
        const sourceVersions: { index: number; version: string }[] = []
        for (const [index, { binding }] of analytics.entries.entries()) {
            const authorization = await this.analytics.authorizeTokenSharing(actor, binding)
            if (authorization) sourceVersions.push({ index, version: authorization.sourceVersion })
        }
        analytics.recheck()
        await this.access.assert(resolved.artifact, actor, 'manage')
        return {
            actor,
            resolved,
            context,
            provider,
            presentation,
            operations,
            analytics,
            // Preserve existing grants for providers without a configuration revision.
            bindingsHash: digestString(
                JSON.stringify(
                    sourceVersions.length ? { entries: analytics.entries, sourceVersions } : analytics.entries
                )
            )
        }
    }

    private current(artifactId: string, scope: { tenantId: string; organizationId: string }) {
        return this.links.findOneBy({
            artifactId,
            tenantId: scope.tenantId,
            organizationId: scope.organizationId,
            shareKey: SHARE_KEY,
            accessMode: 'token_link',
            status: 'active'
        })
    }
    private summary(link: ArtifactLink): ArtifactTokenShare {
        return {
            id: link.id,
            slug: link.slug,
            versionId: link.artifactVersionId!,
            expiresAt: link.expiresAt?.toISOString() ?? null,
            status: isExpired(link) ? 'expired' : 'active',
            url: link.publicUrl
        }
    }
    async inspect(artifactId: string, versionId: string): Promise<ArtifactTokenShareInspection> {
        const actor = this.actor()
        const resolved = await this.artifacts.resolveForManagementAccess({ artifactId, artifactVersionId: versionId })
        await this.access.assert(resolved.artifact, actor, 'manage')
        const link = await this.current(artifactId, actor)
        let allowed: Authorized | undefined
        try {
            allowed = await this.authorizeVersion(artifactId, versionId)
        } catch {
            /* Revocation remains available. */
        }
        return {
            artifactId,
            versionId,
            versionNumber: resolved.version.versionNumber,
            canShare: !!allowed,
            title: resolved.version.title ?? resolved.artifact.title ?? '',
            datasets: (allowed?.analytics.datasets ?? []).map((dataset) => ({
                key: dataset.key,
                title: dataset.title,
                fields: dataset.fields.map((field) => field.label ?? field.id),
                controls: dataset.parameters.map((parameter) => parameter.controlId)
            })),
            link: link ? this.summary(link) : null
        }
    }

    async create(input: TokenShareCreate) {
        const allowed = await this.authorizeVersion(input.artifactId, input.versionId)
        const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null
        if (!input.confirmed || (expiresAt && expiresAt.getTime() <= Date.now())) throw tokenShareInvalid()
        const token = randomBytes(32).toString('base64url'),
            slug = randomBytes(18).toString('base64url')
        const publicUrl = new URL(`/artifacts/open/${slug}`, getConfig().clientBaseUrl).toString()
        const { actor, resolved } = allowed
        const metadata = tokenShareConsentSchema.parse({
            tokenShare: {
                schemaVersion: 1,
                issuerId: actor.userId,
                contentHash: resolved.version.sha256,
                bindingsHash: allowed.bindingsHash,
                operations: allowed.operations
            }
        })
        // Only bounded database operations occur under this lock; all source/provider checks are outside.
        const link = await this.db.transaction(async (manager) => {
            const artifact = await manager.findOne(Artifact, {
                where: {
                    id: input.artifactId,
                    tenantId: actor.tenantId,
                    organizationId: actor.organizationId,
                    status: 'active'
                },
                lock: { mode: 'pessimistic_write' }
            })
            if (!artifact) throw tokenShareUnavailable()
            const repository = manager.getRepository(ArtifactLink)
            const current = await repository.findOneBy({
                artifactId: artifact.id,
                tenantId: actor.tenantId,
                organizationId: actor.organizationId,
                shareKey: SHARE_KEY,
                status: 'active'
            })
            if ((current?.id ?? null) !== input.expectedLinkId) throw new ConflictException()
            if (current) await repository.update(current.id, { status: 'revoked', revokedAt: new Date() })
            return repository.save(
                repository.create({
                    tenantId: actor.tenantId,
                    organizationId: actor.organizationId,
                    userId: artifact.userId,
                    projectId: artifact.projectId,
                    workspaceId: artifact.workspaceId,
                    xpertId: artifact.xpertId,
                    createdById: actor.userId,
                    artifactId: artifact.id,
                    artifactVersionId: input.versionId,
                    versionMode: 'version',
                    shareKey: SHARE_KEY,
                    slug,
                    publicUrl,
                    accessMode: 'token_link',
                    tokenHash: digestString(token),
                    status: 'active',
                    expiresAt,
                    allowDownload: false,
                    disposition: 'inline',
                    accessCount: 0,
                    downloadCount: 0,
                    metadata
                })
            )
        })
        try {
            await this.asIssuer(link, async () => undefined)
            await this.requireCurrent(link)
        } catch (error) {
            await this.links.update({ id: link.id, status: 'active' }, { status: 'revoked', revokedAt: new Date() })
            throw error
        }
        await this.audit(link, 'access', 'create', actor.userId)
        // The fragment is not sent in HTTP URLs, proxy logs or referrers. It is never persisted.
        return { link: this.summary(link), url: `${publicUrl}#token=${token}` }
    }

    async revoke(artifactId: string, expectedLinkId: string) {
        const actor = this.actor()
        const link = await this.current(artifactId, actor)
        if (!link || link.id !== expectedLinkId) throw new ConflictException()
        // Revocation requires management access, but must remain possible after a source becomes unavailable.
        const artifact = await this.artifacts.getArtifact(artifactId)
        await this.access.assert(artifact, actor, 'manage')
        const result = await this.links.update(
            { id: link.id, status: 'active', tenantId: actor.tenantId, organizationId: actor.organizationId },
            { status: 'revoked', revokedAt: new Date() }
        )
        if (!result.affected) throw new ConflictException()
        await this.audit(link, 'revoked', 'revoke', actor.userId)
        return { success: true }
    }

    private async requireCurrent(link: ArtifactLink) {
        const current = await this.links.findOneBy({
            id: link.id,
            tenantId: link.tenantId,
            organizationId: link.organizationId,
            artifactId: link.artifactId,
            artifactVersionId: link.artifactVersionId,
            status: 'active',
            accessMode: 'token_link'
        })
        if (
            !current ||
            isExpired(current) ||
            current.tokenHash !== link.tokenHash ||
            JSON.stringify(current.metadata) !== JSON.stringify(link.metadata)
        )
            throw tokenShareUnavailable()
    }
    private async resolve(slug: string, token: string | undefined) {
        if (!token || !tokenPattern.test(token)) throw tokenShareUnavailable()
        const link = await this.links.findOneBy({ slug, accessMode: 'token_link', status: 'active' })
        if (!link?.tokenHash || isExpired(link) || !safeEqualString(link.tokenHash, digestString(token)))
            throw tokenShareUnavailable()
        return link
    }
    private async asIssuer<T>(link: ArtifactLink, work: (allowed: Authorized) => Promise<T>) {
        const parsed = tokenShareConsentSchema.safeParse(link.metadata)
        if (
            !parsed.success ||
            !link.artifactVersionId ||
            !link.organizationId ||
            link.allowDownload ||
            link.versionMode !== 'version'
        )
            throw tokenShareUnavailable()
        const consent = parsed.data.tokenShare
        if (consent.issuerId !== link.createdById) throw tokenShareUnavailable()
        const identity = await this.commands.execute(
            new ResolveExecutionIdentityCommand({
                kind: 'user',
                tenantId: link.tenantId,
                organizationId: link.organizationId,
                userId: consent.issuerId
            })
        )
        return runWithExecutionIdentity(identity, async () => {
            const allowed = await this.authorizeVersion(link.artifactId, link.artifactVersionId!)
            if (
                allowed.resolved.version.sha256 !== consent.contentHash ||
                allowed.bindingsHash !== consent.bindingsHash ||
                consent.operations.some((operation) => !allowed.operations.includes(operation))
            )
                throw tokenShareUnavailable()
            return work({
                ...allowed,
                operations: consent.operations,
                context: {
                    ...allowed.context,
                    usage: { kind: 'token-share', linkId: link.id, approvedById: consent.issuerId }
                }
            })
        })
    }
    private async execute<T>(
        slug: string,
        token: string | undefined,
        operation: string,
        work: (allowed: Authorized, link: ArtifactLink) => Promise<T>
    ) {
        const link = await this.resolve(slug, token)
        const release = this.budget.acquire(link.id)
        try {
            const result = await this.asIssuer(link, (allowed) => work(allowed, link))
            await this.asIssuer(link, async () => undefined)
            await this.requireCurrent(link)
            await this.audit(link, 'access', operation)
            return result
        } catch {
            await this.audit(link, 'denied', operation)
            // Provider and source diagnostics may contain information outside the approved output.
            throw tokenShareUnavailable()
        } finally {
            release()
        }
    }
    read(slug: string, token: string | undefined): Promise<ArtifactPresentation> {
        return this.execute(slug, token, 'read', async (allowed, link) => ({
            schemaVersion: 1,
            target: { artifactId: link.artifactId, versionId: link.artifactVersionId! },
            title: allowed.resolved.version.title ?? allowed.resolved.artifact.title ?? '',
            versionNumber: allowed.resolved.version.versionNumber,
            readOnly: true,
            allowDownloads: allowed.presentation.allowDownloads === true,
            entry: await allowed.provider.getEntry(),
            data: await allowed.provider.read(allowed.context),
            operations: allowed.operations,
            expiresAt: link.expiresAt?.toISOString() ?? null
        }))
    }
    query(slug: string, token: string | undefined, input: ArtifactPresentationQuery) {
        return this.execute(slug, token, input.operation, async (allowed, link) => {
            if (
                input.target.artifactId !== link.artifactId ||
                input.target.versionId !== link.artifactVersionId ||
                !allowed.operations.includes(input.operation)
            )
                throw tokenShareUnavailable()
            return allowed.provider.query(allowed.context, input)
        })
    }
    private async audit(
        link: ArtifactLink,
        event: 'access' | 'denied' | 'revoked',
        operation: string,
        principalUserId?: string
    ) {
        await this.logs.save(
            this.logs.create({
                tenantId: link.tenantId,
                organizationId: link.organizationId,
                linkId: link.id,
                artifactId: link.artifactId,
                slug: link.slug,
                event,
                accessMode: 'token_link',
                principalUserId: principalUserId ?? null,
                metadata: { operation, executionUserId: link.createdById, audience: 'token-holder' }
            })
        )
    }
}

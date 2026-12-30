import { CACHE_MANAGER } from '@nestjs/cache-manager'
import {
    BadRequestException,
    ForbiddenException,
    Inject,
    Injectable,
    InternalServerErrorException,
    NotFoundException,
    UnauthorizedException
} from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { ConfigService } from '@nestjs/config'
import { CommandBus } from '@nestjs/cqrs'
import type { Cache } from 'cache-manager'
import type { CookieOptions, Request } from 'express'
import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { JwtPayload } from 'jsonwebtoken'
import { sign, verify } from 'jsonwebtoken'
import { t } from 'i18next'
import { SecretTokenBindingType } from '@xpert-ai/contracts'
import type {
    XpertViewFileAccessGrantResult,
    XpertViewFileAccessPurpose,
    XpertViewFileAccessRequest,
    XpertViewFileAccessSessionResult,
    XpertViewRuntimeScopeInput
} from '@xpert-ai/contracts'
import { RequestContext, type WorkspacePortableFileReference } from '@xpert-ai/plugin-sdk'
import { environment } from '@xpert-ai/server-config'
import { User, ViewExtensionService, runWithPlatformRequestTask } from '@xpert-ai/server-core'
import { resolveWorkspaceVolumeScope } from '../file-understanding'
import { VOLUME_CLIENT, VolumeClient, VolumeHandle } from '../shared'
import { ResolveAssistantFileAccessCommand } from '../xpert/assistant-files/commands/index'
import type { ImagePreviewRequest } from './image-preview/image-preview.schema'

export const WORKSPACE_FILE_ACCESS_COOKIE_NAME = 'xpert_workspace_file_access'
const WORKSPACE_FILE_ACCESS_AUDIENCE = 'workspace-view-file-access'
const WORKSPACE_FILE_ACCESS_SUBJECT = 'workspace-view-file-access-session'
const WORKSPACE_FILE_ACCESS_TTL_MS = 60 * 60 * 1000

type WorkspaceFileAccessBinding = {
    tenantId: string
    organizationId: string | null
    userId: string
    hostType: string
    hostId: string
    viewKey: string
    dataScopeKey: string
    runtimeScope: XpertViewRuntimeScopeInput
}

type WorkspaceFileAccessSessionRecord = WorkspaceFileAccessBinding & {
    previewCredentialId?: string
    sessionId: string
    origin: string | null
    expiresAt: string
}

type WorkspaceFileAccessGrantRecord = WorkspaceFileAccessBinding & {
    sessionId: string
    grantId: string
    fileKey: string
    targetId?: string
    purpose: XpertViewFileAccessPurpose
    reference: WorkspacePortableFileReference
    fileName: string
    publicFileName: string
    mimeType: string
    size?: number
    expiresAt: string
}

type WorkspaceFileAccessSessionJwtPayload = JwtPayload &
    WorkspaceFileAccessBinding & {
        sessionId: string
    }

export type WorkspaceFileAccessAuthorization = {
    session: WorkspaceFileAccessSessionRecord
    grant: WorkspaceFileAccessGrantRecord
}

export type WorkspaceFileAccessResolvedFile = {
    volume: VolumeHandle
    filePath: string
}

export type AuthorizedImagePreview = {
    volume: VolumeHandle
    relativePath: string
    fileName: string
    mimeType: string
    scopeKey: string
}

type WorkspaceFileAccessCookie = {
    name: string
    value: string
    options: CookieOptions
}

export type WorkspaceFileAccessSessionCreation = XpertViewFileAccessSessionResult & {
    previewOnly?: boolean
    cookie: WorkspaceFileAccessCookie
}

@Injectable()
export class WorkspaceFileAccessService {
    constructor(
        @Inject(CACHE_MANAGER)
        private readonly cacheManager: Cache,
        private readonly configService: ConfigService,
        private readonly viewExtensionService: ViewExtensionService,
        @Inject(VOLUME_CLIENT)
        private readonly volumeClient: VolumeClient,
        private readonly commandBus: CommandBus,
        @InjectRepository(User) private readonly users: Repository<User>
    ) {}

    async createSession(
        input: {
            hostType: string
            hostId: string
            viewKey: string
            runtimeScope?: XpertViewRuntimeScopeInput
        },
        request: Pick<Request, 'headers' | 'secure'>
    ): Promise<WorkspaceFileAccessSessionCreation> {
        const resolved = await this.viewExtensionService.resolveViewFileAccessContext(
            input.hostType,
            input.hostId,
            input.viewKey,
            { runtimeScope: input.runtimeScope }
        )
        const principal = RequestContext.currentApiPrincipal?.()
        const previewOnly = principal?.clientSecretBindingType === SecretTokenBindingType.PUBLIC_WORKBENCH
        if (previewOnly) {
            if (
                !principal.clientSecretId ||
                principal.grantSource?.kind !== 'project' ||
                principal.grantSource.projectId !== input.runtimeScope?.projectId ||
                resolved.context.hostState?.publicProjectId !== principal.grantSource.projectId ||
                resolved.context.hostState?.publicWorkbenchOnly !== true
            )
                throw new ForbiddenException()
        } else await this.assertAssistantFileAccess(resolved.context)
        const sessionId = randomUUID()
        const expiresAt = new Date(Date.now() + WORKSPACE_FILE_ACCESS_TTL_MS).toISOString()
        const session: WorkspaceFileAccessSessionRecord = {
            sessionId,
            ...(previewOnly && { previewCredentialId: principal.clientSecretId }),
            tenantId: resolved.context.tenantId,
            organizationId: resolved.context.organizationId ?? null,
            userId: resolved.context.userId,
            hostType: resolved.context.hostType,
            hostId: resolved.context.hostId,
            viewKey: resolved.manifest.key,
            dataScopeKey:
                resolved.context.runtimeScope?.dataScopeKey ??
                `${resolved.context.hostType}:${resolved.context.hostId}`,
            runtimeScope: {
                projectId: previewOnly
                    ? input.runtimeScope!.projectId
                    : (resolved.context.runtimeScope?.projectId ?? null),
                conversationId: resolved.context.runtimeScope?.conversationId ?? null
            },
            origin: readRequestOrigin(request),
            expiresAt
        }
        await this.cacheManager.set(this.sessionKey(sessionId), session, WORKSPACE_FILE_ACCESS_TTL_MS)

        const token = sign(
            {
                aud: WORKSPACE_FILE_ACCESS_AUDIENCE,
                sub: WORKSPACE_FILE_ACCESS_SUBJECT,
                sessionId,
                tenantId: session.tenantId,
                organizationId: session.organizationId,
                userId: session.userId,
                hostType: session.hostType,
                hostId: session.hostId,
                viewKey: session.viewKey,
                dataScopeKey: session.dataScopeKey,
                runtimeScope: session.runtimeScope
            },
            this.getJwtSecret(),
            { expiresIn: Math.floor(WORKSPACE_FILE_ACCESS_TTL_MS / 1000) }
        )

        return {
            sessionId,
            expiresAt,
            ...(previewOnly && { previewOnly: true }),
            cookie: {
                name: WORKSPACE_FILE_ACCESS_COOKIE_NAME,
                value: token,
                options: {
                    httpOnly: true,
                    maxAge: WORKSPACE_FILE_ACCESS_TTL_MS,
                    path: this.buildCookiePath(sessionId),
                    sameSite: 'lax',
                    secure: request.secure || request.headers['x-forwarded-proto'] === 'https'
                }
            }
        }
    }

    async createGrant(sessionId: string, request: XpertViewFileAccessRequest): Promise<XpertViewFileAccessGrantResult> {
        const session = await this.requireAuthenticatedSession(sessionId)
        await this.assertAssistantFileAccess(session)
        if (session.previewCredentialId && (request.purpose !== 'preview' || !request.targetId))
            throw new ForbiddenException()
        const resolved = await this.viewExtensionService.resolveViewFileResource(
            session.hostType,
            session.hostId,
            session.viewKey,
            request,
            { runtimeScope: session.runtimeScope }
        )
        this.assertContextMatchesSession(session, {
            tenantId: resolved.context.tenantId,
            organizationId: resolved.context.organizationId ?? null,
            userId: resolved.context.userId,
            hostType: resolved.context.hostType,
            hostId: resolved.context.hostId,
            viewKey: resolved.manifest.key,
            dataScopeKey:
                resolved.context.runtimeScope?.dataScopeKey ??
                `${resolved.context.hostType}:${resolved.context.hostId}`,
            runtimeScope: session.runtimeScope
        })
        this.assertPortableReference(session, resolved.resource.reference)

        const grantId = randomUUID()
        const fileName = normalizeFileName(resolved.resource.fileName)
        const expiresAt = session.expiresAt
        const grant: WorkspaceFileAccessGrantRecord = {
            ...bindingFromSession(session),
            sessionId,
            grantId,
            fileKey: request.fileKey,
            ...(request.targetId ? { targetId: request.targetId } : {}),
            purpose: request.purpose,
            reference: resolved.resource.reference,
            fileName,
            publicFileName: fileName,
            mimeType: resolved.resource.mimeType.trim(),
            ...(typeof resolved.resource.size === 'number' ? { size: resolved.resource.size } : {}),
            expiresAt
        }
        const ttl = Math.max(1, new Date(expiresAt).getTime() - Date.now())
        await this.cacheManager.set(this.grantKey(sessionId, grantId), grant, ttl)

        return {
            url: buildContentUrl(sessionId, grantId, grant.publicFileName),
            expiresAt,
            fileName,
            mimeType: grant.mimeType,
            ...(typeof grant.size === 'number' ? { size: grant.size } : {})
        }
    }

    /** Resolve current View/file authority on every read, including thumbnail cache hits. */
    async authorizeImagePreview(input: ImagePreviewRequest): Promise<AuthorizedImagePreview> {
        const resolved = await this.viewExtensionService.resolveViewFileResource(
            input.hostType,
            input.hostId,
            input.viewKey,
            { fileKey: input.fileKey, targetId: input.targetId, purpose: 'preview' },
            { runtimeScope: input.runtimeScope }
        )
        const context = resolved.context
        if (
            !context.tenantId ||
            !context.userId ||
            context.tenantId !== RequestContext.currentTenantId() ||
            context.userId !== RequestContext.currentUserId() ||
            (context.organizationId ?? null) !== (RequestContext.getOrganizationId() ?? null) ||
            context.hostType !== input.hostType ||
            context.hostId !== input.hostId
        )
            throw new ForbiddenException(errorMessage('WorkspaceFileAccessDenied', 'Workspace file access was denied.'))
        await this.assertAssistantFileAccess(context)
        const reference = resolved.resource.reference
        this.assertPortableReference(context, reference)
        const scope = resolveWorkspaceVolumeScope(reference, {
            tenantId: context.tenantId,
            userId: reference.userId ?? context.userId
        })
        if (!scope)
            throw new NotFoundException(errorMessage('WorkspaceFileAccessNotFound', 'Workspace file was not found.'))
        return {
            volume: this.volumeClient.resolve(scope.volumeScope),
            relativePath: reference.filePath,
            fileName: normalizeFileName(resolved.resource.fileName),
            mimeType: resolved.resource.mimeType.split(';')[0].trim().toLowerCase(),
            scopeKey: JSON.stringify([
                context.tenantId,
                context.organizationId ?? null,
                context.userId,
                context.hostType,
                context.hostId,
                resolved.manifest.key,
                context.runtimeScope?.projectId ?? null,
                context.runtimeScope?.conversationId ?? null,
                input.fileKey,
                input.targetId ?? null,
                scope.volumeScope
            ])
        }
    }

    async revokeSession(sessionId: string): Promise<void> {
        await this.requireAuthenticatedSession(sessionId)
        await this.cacheManager.del(this.sessionKey(sessionId))
    }

    async authorizeContent(
        sessionId: string,
        grantId: string,
        publicFileName: string,
        token: string
    ): Promise<WorkspaceFileAccessAuthorization> {
        const payload = this.verifySessionToken(token)
        if (!payload || payload.sessionId !== sessionId) {
            throw new UnauthorizedException(
                errorMessage('WorkspaceFileAccessInvalidSession', 'Workspace file access session is invalid.')
            )
        }

        const session = await this.cacheManager.get<WorkspaceFileAccessSessionRecord>(this.sessionKey(sessionId))
        if (
            !session ||
            session.previewCredentialId ||
            !sessionMatchesPayload(session, payload) ||
            hasExpired(session.expiresAt)
        ) {
            throw new UnauthorizedException(
                errorMessage('WorkspaceFileAccessInvalidSession', 'Workspace file access session is invalid.')
            )
        }
        const grant = await this.cacheManager.get<WorkspaceFileAccessGrantRecord>(this.grantKey(sessionId, grantId))
        if (
            !grant ||
            grant.sessionId !== sessionId ||
            grant.publicFileName !== publicFileName ||
            !bindingsMatch(session, grant) ||
            hasExpired(grant.expiresAt)
        ) {
            throw new NotFoundException(errorMessage('WorkspaceFileAccessNotFound', 'Workspace file was not found.'))
        }

        // The signed cookie proves who obtained the grant, not that they still have access.
        // Rebuild a narrow request context from the authenticated session and current user,
        // then use the same host/resource checks as bearer-authenticated reads. Never inherit
        // an ambient caller's identity, roles or runtime headers on this public endpoint.
        const user = await this.users.findOne({
            where: { id: session.userId, tenantId: session.tenantId },
            relations: ['role', 'role.rolePermissions']
        })
        if (!user) {
            throw new UnauthorizedException(
                errorMessage('WorkspaceFileAccessInvalidSession', 'Workspace file access session is invalid.')
            )
        }
        const request = {
            user,
            headers: {
                'tenant-id': session.tenantId,
                ...(session.organizationId ? { 'organization-id': session.organizationId } : {})
            }
        }
        return runWithPlatformRequestTask(request, () =>
            this.authorizeAuthenticatedContent(sessionId, grantId, publicFileName)
        )
    }

    resolveAuthorizedFile(authorization: WorkspaceFileAccessAuthorization): WorkspaceFileAccessResolvedFile {
        const { session, grant } = authorization
        this.assertPortableReference(session, grant.reference)
        const resolved = resolveWorkspaceVolumeScope(grant.reference, {
            tenantId: session.tenantId,
            userId: grant.reference.userId ?? session.userId
        })
        if (!resolved) {
            throw new NotFoundException(errorMessage('WorkspaceFileAccessNotFound', 'Workspace file was not found.'))
        }
        const volume = this.volumeClient.resolve(resolved.volumeScope)
        return {
            volume,
            filePath: volume.path(grant.reference.filePath)
        }
    }

    /** Native hosts authenticate explicitly when their embedded browser cannot retain file cookies. */
    async authorizeAuthenticatedDownload(sessionId: string, grantId: string, fileName: string) {
        return this.authorizeAuthenticatedContent(sessionId, grantId, fileName, 'download')
    }

    /** Revalidate the owner, stored scope and current resource before returning granted bytes. */
    async authorizeAuthenticatedContent(
        sessionId: string,
        grantId: string,
        fileName: string,
        requiredPurpose?: XpertViewFileAccessPurpose
    ): Promise<WorkspaceFileAccessAuthorization> {
        const session = await this.requireAuthenticatedSession(sessionId)
        await this.assertAssistantFileAccess(session)
        const grant = await this.cacheManager.get<WorkspaceFileAccessGrantRecord>(this.grantKey(sessionId, grantId))
        if (
            !grant ||
            grant.sessionId !== sessionId ||
            grant.publicFileName !== fileName ||
            (session.previewCredentialId && grant.purpose !== 'preview') ||
            (requiredPurpose && grant.purpose !== requiredPurpose) ||
            !bindingsMatch(session, grant) ||
            hasExpired(grant.expiresAt)
        )
            throw new NotFoundException(errorMessage('WorkspaceFileAccessNotFound', 'Workspace file was not found.'))
        // Recheck current View/resource access; a previously issued grant is not a new authorization.
        const resolved = await this.viewExtensionService.resolveViewFileResource(
            session.hostType,
            session.hostId,
            session.viewKey,
            { fileKey: grant.fileKey, targetId: grant.targetId, purpose: grant.purpose },
            { runtimeScope: session.runtimeScope }
        )
        this.assertContextMatchesSession(session, {
            tenantId: resolved.context.tenantId,
            organizationId: resolved.context.organizationId ?? null,
            userId: resolved.context.userId,
            hostType: resolved.context.hostType,
            hostId: resolved.context.hostId,
            viewKey: resolved.manifest.key,
            dataScopeKey:
                resolved.context.runtimeScope?.dataScopeKey ??
                `${resolved.context.hostType}:${resolved.context.hostId}`,
            runtimeScope: session.runtimeScope
        })
        this.assertPortableReference(session, resolved.resource.reference)
        // A file key can be rebound. An old grant must never select a different or withdrawn file.
        const volumeScope = (reference: WorkspacePortableFileReference) =>
            resolveWorkspaceVolumeScope(reference, {
                tenantId: session.tenantId,
                userId: reference.userId ?? session.userId
            })
        if (
            resolved.resource.reference.filePath !== grant.reference.filePath ||
            !isDeepStrictEqual(volumeScope(resolved.resource.reference), volumeScope(grant.reference))
        ) {
            throw new NotFoundException(errorMessage('WorkspaceFileAccessNotFound', 'Workspace file was not found.'))
        }
        return { session, grant }
    }

    assertRequestOrigin(
        session: WorkspaceFileAccessSessionRecord,
        request: Pick<Request, 'headers'>,
        purpose?: XpertViewFileAccessPurpose
    ): string | null {
        const origin = readRequestOrigin(request)
        if (origin === session.origin || origin === workspaceFileContentOrigin()) {
            return origin
        }

        // Sandboxed Remote Views can have an opaque document origin. Chromium
        // consequently omits both Origin and Referer from an <img> request, but
        // still sends trustworthy Fetch Metadata. The request is already bound
        // to an HttpOnly session cookie and an opaque, short-lived grant; only
        // admit the exact same-origin or same-site image subresource shape for previews.
        if (!origin && purpose === 'preview' && isSameSiteImageRequest(request.headers)) {
            return null
        }

        // Blob-backed, same-origin plugin iframes can fetch preview bytes without
        // Origin or Referer. The guard has already verified the cookie and grant;
        // accept only this browser fetch shape, never an explicit invalid origin.
        if (
            purpose === 'preview' &&
            request.headers.origin === undefined &&
            request.headers.referer === undefined &&
            isSameOriginFetchRequest(request.headers)
        ) {
            return null
        }

        // A sandboxed Remote View has an opaque origin. When it follows the
        // one-time download URL, browsers intentionally omit both Origin and
        // Referer even though the parent host created the authenticated,
        // HttpOnly-cookie-bound session. Permit only that attachment flow;
        // other previews and any explicit mismatched origin remain denied.
        if (!origin && purpose === 'download') {
            return null
        }

        throw new ForbiddenException(errorMessage('WorkspaceFileAccessDenied', 'Workspace file access was denied.'))
    }

    buildCookiePath(sessionId: string): string {
        return `/api/workspace-files/content/${sessionId}`
    }

    /** Resolve only the stored host after checking the session's tenant, organization and owner. */
    async getAuthenticatedSessionHost(sessionId: string): Promise<{ hostType: string; hostId: string }> {
        const session = await this.requireAuthenticatedSession(sessionId)
        return { hostType: session.hostType, hostId: session.hostId }
    }

    /** Delegated entry points bind an owner-checked file session to their authorized runtime. */
    async assertAuthenticatedSessionScope(sessionId: string, hostId: string, runtimeScope: XpertViewRuntimeScopeInput) {
        const session = await this.requireAuthenticatedSession(sessionId)
        if (
            session.hostType !== 'agent' ||
            session.hostId !== hostId ||
            !runtimeScopesMatch(session.runtimeScope, runtimeScope)
        ) {
            throw new ForbiddenException(errorMessage('WorkspaceFileAccessDenied', 'Workspace file access was denied.'))
        }
    }

    private async requireAuthenticatedSession(sessionId: string): Promise<WorkspaceFileAccessSessionRecord> {
        const session = await this.cacheManager.get<WorkspaceFileAccessSessionRecord>(this.sessionKey(sessionId))
        if (!session || hasExpired(session.expiresAt)) {
            throw new NotFoundException(
                errorMessage('WorkspaceFileAccessNotFound', 'Workspace file access session was not found.')
            )
        }
        const principal = RequestContext.currentApiPrincipal?.()
        if (
            session.previewCredentialId ||
            principal?.clientSecretBindingType === SecretTokenBindingType.PUBLIC_WORKBENCH
        ) {
            if (
                principal?.clientSecretBindingType !== SecretTokenBindingType.PUBLIC_WORKBENCH ||
                !session.previewCredentialId ||
                session.previewCredentialId !== principal.clientSecretId ||
                principal.grantSource?.kind !== 'project' ||
                session.runtimeScope.projectId !== principal.grantSource.projectId ||
                principal.resourceScope?.kind !== 'assistant' ||
                session.hostId !== principal.resourceScope.xpertId
            )
                throw new ForbiddenException()
        }
        const current = {
            tenantId: RequestContext.currentTenantId(),
            organizationId: RequestContext.getOrganizationId(),
            userId: RequestContext.currentUserId()
        }
        if (
            !current.tenantId ||
            !current.userId ||
            session.tenantId !== current.tenantId ||
            session.organizationId !== (current.organizationId ?? null) ||
            session.userId !== current.userId
        ) {
            throw new NotFoundException(
                errorMessage('WorkspaceFileAccessNotFound', 'Workspace file access session was not found.')
            )
        }
        return session
    }

    private async assertAssistantFileAccess(binding: {
        hostType: string
        hostId: string
        runtimeScope?: XpertViewRuntimeScopeInput
    }) {
        // Project Views retain their independently checked Project membership and binding.
        if (binding.hostType === 'agent' && !binding.runtimeScope?.projectId) {
            await this.commandBus.execute(new ResolveAssistantFileAccessCommand(binding.hostId, 'read', 'runtime'))
        }
    }

    private assertContextMatchesSession(
        session: WorkspaceFileAccessSessionRecord,
        context: WorkspaceFileAccessBinding
    ) {
        if (!bindingsMatch(session, context)) {
            throw new NotFoundException(errorMessage('WorkspaceFileAccessNotFound', 'Workspace file was not found.'))
        }
    }

    private assertPortableReference(session: { tenantId: string }, reference: WorkspacePortableFileReference) {
        if (
            reference.source !== 'platform.workspace.files' ||
            !reference.filePath?.trim() ||
            !reference.tenantId ||
            reference.tenantId !== session.tenantId
        ) {
            throw new BadRequestException(
                errorMessage(
                    'WorkspaceFileAccessInvalidReference',
                    'View file access requires a scoped Workspace Files reference.'
                )
            )
        }
    }

    private verifySessionToken(token: string): WorkspaceFileAccessSessionJwtPayload | null {
        try {
            const payload = verify(token, this.getJwtSecret(), { audience: WORKSPACE_FILE_ACCESS_AUDIENCE })
            return isSessionJwtPayload(payload) ? payload : null
        } catch {
            return null
        }
    }

    private getJwtSecret(): string {
        const secret = this.configService.get<string>('JWT_SECRET', { infer: true })
        if (!secret?.trim()) {
            throw new InternalServerErrorException(
                errorMessage('WorkspaceFileAccessUnavailable', 'Workspace file access is not configured.')
            )
        }
        return secret
    }

    private sessionKey(sessionId: string) {
        return `workspace-file-access:session:${sessionId}`
    }

    private grantKey(sessionId: string, grantId: string) {
        return `workspace-file-access:grant:${sessionId}:${grantId}`
    }
}

function bindingFromSession(session: WorkspaceFileAccessSessionRecord): WorkspaceFileAccessBinding {
    return {
        tenantId: session.tenantId,
        organizationId: session.organizationId,
        userId: session.userId,
        hostType: session.hostType,
        hostId: session.hostId,
        viewKey: session.viewKey,
        dataScopeKey: session.dataScopeKey,
        runtimeScope: session.runtimeScope
    }
}

function bindingsMatch(left: WorkspaceFileAccessBinding, right: WorkspaceFileAccessBinding) {
    return (
        left.tenantId === right.tenantId &&
        left.organizationId === right.organizationId &&
        left.userId === right.userId &&
        left.hostType === right.hostType &&
        left.hostId === right.hostId &&
        left.viewKey === right.viewKey &&
        left.dataScopeKey === right.dataScopeKey &&
        runtimeScopesMatch(left.runtimeScope, right.runtimeScope)
    )
}

function sessionMatchesPayload(
    session: WorkspaceFileAccessSessionRecord,
    payload: WorkspaceFileAccessSessionJwtPayload
) {
    return session.sessionId === payload.sessionId && bindingsMatch(session, payload)
}

function isSessionJwtPayload(value: string | JwtPayload): value is WorkspaceFileAccessSessionJwtPayload {
    return (
        typeof value !== 'string' &&
        value.sub === WORKSPACE_FILE_ACCESS_SUBJECT &&
        audienceIncludes(value.aud, WORKSPACE_FILE_ACCESS_AUDIENCE) &&
        isNonEmptyString(value.sessionId) &&
        isNonEmptyString(value.tenantId) &&
        (value.organizationId === null || typeof value.organizationId === 'string') &&
        isNonEmptyString(value.userId) &&
        isNonEmptyString(value.hostType) &&
        isNonEmptyString(value.hostId) &&
        isNonEmptyString(value.viewKey) &&
        isNonEmptyString(value.dataScopeKey) &&
        isRuntimeScopeInput(value.runtimeScope)
    )
}

function runtimeScopesMatch(left: XpertViewRuntimeScopeInput, right: XpertViewRuntimeScopeInput) {
    return (
        (left.projectId ?? null) === (right.projectId ?? null) &&
        (left.conversationId ?? null) === (right.conversationId ?? null)
    )
}

function isRuntimeScopeInput(value: unknown): value is XpertViewRuntimeScopeInput {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false
    const scope = value as { projectId?: unknown; conversationId?: unknown }
    return (
        (scope.projectId === undefined || scope.projectId === null || typeof scope.projectId === 'string') &&
        (scope.conversationId === undefined ||
            scope.conversationId === null ||
            typeof scope.conversationId === 'string')
    )
}

function audienceIncludes(value: JwtPayload['aud'], expected: string) {
    return value === expected || (Array.isArray(value) && value.includes(expected))
}

function readRequestOrigin(request: Pick<Request, 'headers'>): string | null {
    const origin =
        firstHeaderValue(request.headers.origin) ?? originFromReferer(firstHeaderValue(request.headers.referer))
    if (!origin) {
        return null
    }
    try {
        const parsed = new URL(origin)
        return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.origin : null
    } catch {
        return null
    }
}

function originFromReferer(value: string | null): string | null {
    if (!value) {
        return null
    }
    try {
        return new URL(value).origin
    } catch {
        return null
    }
}

function firstHeaderValue(value: string | string[] | undefined): string | null {
    const first = Array.isArray(value) ? value[0] : value
    return isNonEmptyString(first) ? first.trim() : null
}

function normalizeFileName(value: string) {
    const normalized = basename(value.trim())
        .replace(/[\u0000-\u001f\u007f]/g, '')
        .trim()
    return normalized || 'workspace-file'
}

function buildContentUrl(sessionId: string, grantId: string, fileName: string) {
    const path = `/api/workspace-files/content/${encodeURIComponent(sessionId)}/${encodeURIComponent(grantId)}/${encodeURIComponent(fileName)}`
    return new URL(path, ensureTrailingSlash(environment.baseUrl)).toString()
}

function ensureTrailingSlash(value: string) {
    return value.endsWith('/') ? value : `${value}/`
}

function workspaceFileContentOrigin() {
    return new URL(ensureTrailingSlash(environment.baseUrl)).origin
}

function isSameSiteImageRequest(headers: Request['headers']) {
    const fetchSite = headers['sec-fetch-site']
    return (
        (fetchSite === 'same-origin' || fetchSite === 'same-site') &&
        headers['sec-fetch-mode'] === 'no-cors' &&
        headers['sec-fetch-dest'] === 'image'
    )
}

function isSameOriginFetchRequest(headers: Request['headers']) {
    return (
        headers['sec-fetch-site'] === 'same-origin' &&
        headers['sec-fetch-mode'] === 'cors' &&
        headers['sec-fetch-dest'] === 'empty'
    )
}

function hasExpired(expiresAt: string) {
    return new Date(expiresAt).getTime() <= Date.now()
}

function isNonEmptyString(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0
}

function errorMessage(key: string, defaultValue: string) {
    return t(`server-ai:Error.${key}`, { defaultValue })
}

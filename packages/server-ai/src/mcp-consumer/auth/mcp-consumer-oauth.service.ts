import type { IXpertToolset, TMCPServer, TMcpConsumerAuth } from '@xpert-ai/contracts'
import { environment, type ConfigService } from '@xpert-ai/server-config'
import { decryptSecret, encryptSecret } from '@xpert-ai/server-core'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { OAuthClientMetadataSchema } from '@modelcontextprotocol/sdk-oauth/shared/auth.js'
import { auth, type OAuthDiscoveryState } from '@modelcontextprotocol/sdk-oauth/client/auth.js'
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import { guardedOAuthFetch, normalizeTrustedUrl } from '../../mcp/oauth-network'
import { invalidSetup, OAuthDraft } from '../mcp-setup.schema'
import { assertMcpMember } from './mcp-member'
import { draftScope, discardDrafts } from './mcp-draft'
import type {
    OAuthClientInformation,
    OAuthClientInformationFull,
    OAuthTokens
} from '@modelcontextprotocol/sdk/shared/auth.js'
import { OAuthClientInformationSchema, OAuthTokensSchema } from '@modelcontextprotocol/sdk/shared/auth.js'
import { BadRequestException, ConflictException, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { t } from 'i18next'
import { InjectRepository } from '@nestjs/typeorm'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { EntityManager, IsNull, LessThanOrEqual, Not, Repository } from 'typeorm'
import { XpertWorkspaceAccessService } from '../../xpert-workspace'
import { XpertToolset } from '../../xpert-toolset/xpert-toolset.entity'
import { configureMcpConsumerAuthProviderResolver, McpConsumerAuthProviderRequest } from './mcp-consumer-auth.registry'
import { McpConsumerOAuthCredential } from './mcp-consumer-oauth-credential.entity'
import { McpConsumerOAuthSession } from './mcp-consumer-oauth-session.entity'
import { oauthRevision } from '../upgrade/fingerprint'

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000
const OAUTH_EXPIRY_SKEW_MS = 30 * 1000

// Both workspace settings and message cards must use the same registered redirect URI.
export function mcpCallbackUrl(configService?: ConfigService) {
    const apiBaseUrl =
        (configService?.get('baseUrl') as string | undefined) || process.env.API_BASE_URL || 'http://localhost:3000'
    return new URL('/api/xpert-toolset/mcp-consumer/oauth/callback', apiBaseUrl).toString()
}

class McpConnectorRequiredError extends BadRequestException {
    constructor() {
        super({ code: 'client_required', message: t('server-ai:McpAccess.client_required'), statusCode: 400 })
    }
}

type StoredOAuthCredential = {
    version: 1
    serverUrl?: string
    clientInformation?: OAuthClientInformation
    tokens?: OAuthTokens
}

type OAuthSubject = {
    type: 'user' | 'organization'
    id: string
}

export type McpConsumerOAuthStatus = {
    status: 'disconnected' | 'pending' | 'connected' | 'expired' | 'error'
    authorizationUrl?: string | null
    expiresAt?: string | null
    scopes?: string[]
    message?: string | null
}

@Injectable()
export class McpConsumerOAuthService implements OnModuleInit, OnModuleDestroy {
    private readonly encryptionKey = environment.secretsEncryptionKey

    constructor(
        @InjectRepository(McpConsumerOAuthCredential)
        private readonly credentialRepository: Repository<McpConsumerOAuthCredential>,
        @InjectRepository(McpConsumerOAuthSession)
        private readonly sessionRepository: Repository<McpConsumerOAuthSession>,
        @InjectRepository(XpertToolset)
        private readonly toolsetRepository: Repository<XpertToolset>,
        private readonly workspaceAccess: XpertWorkspaceAccessService
    ) {}

    onModuleInit() {
        configureMcpConsumerAuthProviderResolver((request) => this.resolveRuntimeProvider(request))
    }

    onModuleDestroy() {
        configureMcpConsumerAuthProviderResolver(null)
    }

    async begin(
        input: {
            workspaceId: string
            toolsetId: string
            serverName: string
            revision?: string
            redirectUri: string
        },
        personalResource = false
    ): Promise<McpConsumerOAuthStatus> {
        if (personalResource) await assertMcpMember(this.workspaceAccess, input.workspaceId)
        else await this.workspaceAccess.assertCanManage(input.workspaceId)
        const { toolset, server, authConfig } = await this.requireOAuthServer(input)
        if (input.revision !== undefined && input.revision !== oauthRevision(toolset.id, input.serverName, server))
            throw new ConflictException({ code: 'consent_changed' })
        if (personalResource && authConfig.binding !== 'user') throw invalidSetup()
        const userId = RequestContext.currentUserId()
        if (!userId) throw new BadRequestException('MCP OAuth requires an authenticated user')
        const subject = resolveSubject(authConfig, userId, toolset.organizationId)
        const current = (await this.readStoredCredential(toolset.id, input.serverName, subject, server.url))?.credential
        if (hasUsableTokens(current)) return toStatus(current)

        return this.start(input, toolset, server, subject, authConfig, userId, false)
    }

    async beginDraft(workspaceId: string, config: OAuthDraft, redirectUri: string) {
        const { workspace } = await this.workspaceAccess.assertCanWrite(workspaceId)
        if (config.binding === 'organization') await this.workspaceAccess.assertCanManage(workspaceId)
        const userId = RequestContext.currentUserId()
        if (!userId || !workspace.organizationId || workspace.organizationId !== RequestContext.getOrganizationId())
            throw invalidSetup()
        const id = randomUUID()
        await discardDrafts(this.sessionRepository.manager)
        const subject = resolveSubject({ type: 'oauth', binding: config.binding }, userId, workspace.organizationId)
        const status = await this.start(
            { workspaceId, serverName: '', redirectUri },
            { id, tenantId: workspace.tenantId, organizationId: workspace.organizationId },
            { url: normalizeTrustedUrl(config.url, 'MCP').toString() },
            subject,
            config,
            userId,
            true
        ).catch(async (error: unknown) => {
            await this.cancelDraft(workspaceId, id)
            if (error instanceof McpConnectorRequiredError) throw error
            throw invalidSetup()
        })
        return { ...status, toolsetId: id }
    }

    async draftStatus(workspaceId: string, id: string): Promise<McpConsumerOAuthStatus> {
        const session = await this.sessionRepository.findOne({ where: draftScope(workspaceId, id) })
        if (!session) throw invalidSetup()
        if (session.subjectType === 'organization') await this.workspaceAccess.assertCanManage(workspaceId)
        const credential = (await this.readSessionCredential(session))?.credential
        if (session.consumedAt && !session.authorizationUrl)
            return credential?.connectedAt ? toStatus(credential) : { status: 'error' }
        return { status: 'pending' }
    }

    async cancelDraft(workspaceId: string, id: string) {
        await discardDrafts(this.sessionRepository.manager, draftScope(workspaceId, id))
    }

    private async start(
        input: { workspaceId: string; serverName: string; redirectUri: string },
        toolset: Pick<IXpertToolset, 'tenantId' | 'organizationId' | 'id'>,
        server: { url?: string },
        subject: OAuthSubject,
        authConfig: { scopes?: string[] },
        userId: string,
        draft: boolean
    ): Promise<McpConsumerOAuthStatus> {
        const state = (draft ? 'setup.' : '') + randomBytes(32).toString('base64url')
        const session = await this.sessionRepository.save(
            this.sessionRepository.create({
                tenantId: toolset.tenantId,
                organizationId: toolset.organizationId ?? null,
                workspaceId: input.workspaceId,
                toolsetId: toolset.id,
                serverName: input.serverName,
                subjectType: subject.type,
                subjectId: subject.id,
                userId,
                serverUrl: requireHttpUrl(server.url),
                redirectUri: requireHttpUrl(input.redirectUri),
                scopes: authConfig.scopes ?? null,
                stateHash: hashState(state),
                expiresAt: new Date(Date.now() + OAUTH_STATE_TTL_MS)
            })
        )
        const provider = new PersistentOAuthProvider(this, {
            state,
            session,
            redirectUri: session.redirectUri,
            scopes: authConfig.scopes
        })
        const result = await auth(provider, {
            fetchFn: guardedConsumerFetch,
            serverUrl: session.serverUrl,
            scope: authConfig.scopes?.join(' ')
        }).catch(async (error: unknown) => {
            // Drafts have their own cleanup. A failed start cannot complete a callback.
            if (!draft) await this.consumeSession(session)
            throw error
        })
        if (result === 'AUTHORIZED') {
            await this.consumeSession(session)
            const saved = (await this.readSessionCredential(session))?.credential
            return saved ? toStatus(saved) : { status: 'disconnected' as const }
        }
        return {
            status: 'pending',
            authorizationUrl: provider.authorizationUrl,
            expiresAt: session.expiresAt.toISOString(),
            scopes: authConfig.scopes
        }
    }

    async complete(input: { state: string; code: string }) {
        if (!input.state) throw invalidSetup()
        const session = await this.findSession(input.state)
        if (!session || session.consumedAt || session.expiresAt.getTime() < Date.now()) {
            throw new BadRequestException('Invalid or expired MCP OAuth state')
        }
        if (!input.code) {
            await this.consumeSession(session)
            throw invalidSetup()
        }
        const provider = new PersistentOAuthProvider(this, {
            state: input.state,
            session,
            redirectUri: session.redirectUri,
            scopes: session.scopes ?? undefined
        })
        const claimed = await this.sessionRepository.update(
            { id: session.id, consumedAt: IsNull() },
            { consumedAt: new Date() }
        )
        if (claimed.affected !== 1) throw invalidSetup()
        try {
            await this.assertSessionTarget(session)
            const result = await auth(provider, {
                fetchFn: guardedConsumerFetch,
                serverUrl: session.serverUrl,
                authorizationCode: input.code,
                scope: session.scopes?.join(' ')
            })
            if (result !== 'AUTHORIZED') throw invalidSetup()
        } finally {
            await this.consumeSession(session)
        }
        return { workspaceId: session.workspaceId, toolsetId: session.toolsetId }
    }

    async callbackContext(state: string) {
        const session = state ? await this.findSession(state) : null
        return session ? { workspaceId: session.workspaceId, toolsetId: session.toolsetId } : null
    }

    async status(
        input: {
            workspaceId: string
            toolsetId: string
            serverName: string
        },
        personalResource = false,
        discoveryAssistantId?: string
    ): Promise<McpConsumerOAuthStatus> {
        if (personalResource) await assertMcpMember(this.workspaceAccess, input.workspaceId, discoveryAssistantId)
        else await this.workspaceAccess.assertCanRead(input.workspaceId)
        const { toolset, server, authConfig } = await this.requireOAuthServer(input)
        if (personalResource && authConfig.binding !== 'user') throw invalidSetup()
        const userId = RequestContext.currentUserId()
        if (!userId) return { status: 'disconnected' }
        const subject = resolveSubject(authConfig, userId, toolset.organizationId)
        const credential = (await this.readStoredCredential(toolset.id, input.serverName, subject, server.url))
            ?.credential
        if (credential?.connectedAt) return toStatus(credential)
        const session = await this.sessionRepository.findOne({
            where: {
                toolsetId: toolset.id,
                serverName: input.serverName,
                subjectType: subject.type,
                subjectId: subject.id,
                serverUrl: requireHttpUrl(server.url)
            },
            order: { createdAt: 'DESC' }
        })
        if (session?.authorizationUrl && !session.consumedAt && session.expiresAt.getTime() >= Date.now()) {
            return {
                status: 'pending',
                authorizationUrl: session.userId === userId ? session.authorizationUrl : undefined,
                expiresAt: session.expiresAt.toISOString(),
                scopes: session.scopes ?? undefined
            }
        }
        return { status: 'disconnected' }
    }

    async disconnect(input: { workspaceId: string; toolsetId: string; serverName: string }, personalResource = false) {
        if (personalResource) await assertMcpMember(this.workspaceAccess, input.workspaceId)
        else await this.workspaceAccess.assertCanManage(input.workspaceId)
        const { toolset, authConfig } = await this.requireOAuthServer(input)
        if (personalResource && authConfig.binding !== 'user') throw invalidSetup()
        const userId = RequestContext.currentUserId()
        if (!userId) throw new BadRequestException('MCP OAuth requires an authenticated user')
        const subject = resolveSubject(authConfig, userId, toolset.organizationId)
        const scope = {
            toolsetId: toolset.id,
            serverName: input.serverName,
            subjectType: subject.type,
            subjectId: subject.id
        }
        // A claimed callback is still in flight. Revoke its session before removing its credential.
        await this.sessionRepository.manager.transaction(async (tx) => {
            await tx.delete(McpConsumerOAuthSession, scope)
            await tx.delete(McpConsumerOAuthCredential, scope)
        })
        return { status: 'disconnected' as const }
    }

    async clientInformation(session: McpConsumerOAuthSession) {
        return (await this.readSessionCredential(session))?.payload.clientInformation
    }

    async tokens(session: McpConsumerOAuthSession) {
        return (await this.readSessionCredential(session))?.payload.tokens
    }

    async saveClientInformation(input: {
        session: McpConsumerOAuthSession
        clientInformation: OAuthClientInformationFull
    }) {
        await this.saveCredential(input.session, { clientInformation: input.clientInformation })
    }

    async saveTokens(input: { session: McpConsumerOAuthSession; tokens: OAuthTokens }) {
        await this.saveCredential(input.session, { tokens: input.tokens })
    }

    async saveCodeVerifier(session: McpConsumerOAuthSession, codeVerifier: string) {
        const result = await this.sessionRepository.update(
            { id: session.id, stateHash: session.stateHash, consumedAt: IsNull() },
            { codeVerifierCiphertext: encryptSecret(codeVerifier, this.encryptionKey) }
        )
        if (result.affected !== 1) throw invalidSetup()
    }

    async codeVerifier(session: McpConsumerOAuthSession) {
        const loaded = await this.sessionRepository
            .createQueryBuilder('session')
            .addSelect('session.codeVerifierCiphertext')
            .where('session.id = :id', { id: session.id })
            .getOne()
        if (!loaded?.codeVerifierCiphertext) throw new BadRequestException('MCP OAuth code verifier is missing')
        return decryptSecret(loaded.codeVerifierCiphertext, this.encryptionKey)
    }

    async saveAuthorizationUrl(session: McpConsumerOAuthSession, authorizationUrl: string) {
        const result = await this.sessionRepository.update(
            { id: session.id, stateHash: session.stateHash, consumedAt: IsNull() },
            { authorizationUrl }
        )
        if (result.affected !== 1) throw invalidSetup()
    }

    private async resolveRuntimeProvider(request: McpConsumerAuthProviderRequest) {
        if (request.server.auth?.type !== 'oauth') return undefined
        if (!request.toolset.id || !request.server.url)
            throw new Error('Persisted MCP OAuth requires a saved HTTP toolset')
        const subject = resolveSubject(request.server.auth, request.userId, request.organizationId)
        const { toolset, server } = request
        const id = toolset.id
        if (!request.tenantId || !request.organizationId) throw invalidSetup()
        const saved = await this.toolsetRepository.findOne({
            where: { id, tenantId: request.tenantId, organizationId: request.organizationId }
        })
        let key = request.serverName
        if (saved) {
            if (toolset.workspaceId && toolset.workspaceId !== saved.workspaceId) throw invalidSetup()
            const servers = readMcpServers(saved)
            if (!Object.hasOwn(servers, key) && Object.hasOwn(servers, '') && key === (saved.name || 'default'))
                key = ''
            const source = readMcpServer(saved, key)
            if (
                source.auth?.type !== 'oauth' ||
                source.auth.binding !== subject.type ||
                requireHttpUrl(source.url) !== requireHttpUrl(server.url)
            )
                throw invalidSetup()
        } else {
            const session = await this.sessionRepository.findOne({ where: draftScope(toolset.workspaceId, id) })
            if (
                !session?.consumedAt ||
                session.subjectId !== subject.id ||
                session.subjectType !== subject.type ||
                session.serverUrl !== requireHttpUrl(server.url) ||
                JSON.stringify(session.scopes ?? []) !== JSON.stringify(request.server.auth.scopes ?? [])
            )
                throw invalidSetup()
            key = ''
        }
        const stored = await this.readStoredCredential(id, key, subject, server.url)
        const credential = stored?.credential
        if (
            credential &&
            (credential.tenantId !== request.tenantId ||
                credential.organizationId !== request.organizationId ||
                (toolset.workspaceId && credential.workspaceId !== toolset.workspaceId))
        )
            throw invalidSetup()
        if (!credential) throw new McpConsumerOAuthAuthorizationRequiredError(request.toolset.id, request.serverName)
        const runtimeSession = runtimeSessionForCredential(credential, request.server.url)
        const provider = new PersistentOAuthProvider(this, {
            session: runtimeSession,
            redirectUri: runtimeSession.redirectUri,
            scopes: request.server.auth.scopes
        })
        if (!hasUsableTokens(credential)) {
            if (!stored?.payload.tokens?.refresh_token) {
                throw new McpConsumerOAuthAuthorizationRequiredError(request.toolset.id, request.serverName)
            }
            const result = await auth(provider, {
                fetchFn: guardedConsumerFetch,
                serverUrl: request.server.url,
                scope: request.server.auth.scopes?.join(' ')
            })
            if (result !== 'AUTHORIZED') {
                throw new McpConsumerOAuthAuthorizationRequiredError(request.toolset.id, request.serverName)
            }
        }
        return provider
    }

    private async requireOAuthServer(input: { workspaceId: string; toolsetId: string; serverName: string }) {
        const toolset = await this.toolsetRepository.findOne({
            where: {
                id: input.toolsetId,
                workspaceId: input.workspaceId,
                tenantId: RequestContext.currentTenantId()
            }
        })
        if (!toolset) throw new BadRequestException('MCP toolset was not found')
        if (toolset.organizationId !== RequestContext.getOrganizationId()) throw invalidSetup()
        const server = readMcpServer(toolset, input.serverName)
        if (server.auth?.type !== 'oauth') throw new BadRequestException('MCP server is not configured for OAuth')
        return { toolset, server, authConfig: server.auth }
    }

    private async assertSessionTarget(session: McpConsumerOAuthSession, tx?: EntityManager) {
        // A setup draft has no persisted toolset until it is confirmed.
        if (session.stateHash.startsWith('setup:')) return
        const repository = tx ? tx.getRepository(XpertToolset) : this.toolsetRepository
        const toolset = await repository.findOne({
            where: {
                id: session.toolsetId,
                workspaceId: session.workspaceId,
                tenantId: session.tenantId,
                organizationId: session.organizationId
            },
            loadEagerRelations: false,
            ...(tx ? { lock: { mode: 'pessimistic_read' as const } } : {})
        })
        if (!toolset) throw invalidSetup()
        const server = readMcpServer(toolset, session.serverName)
        if (
            server.auth?.type !== 'oauth' ||
            server.auth.binding !== session.subjectType ||
            requireHttpUrl(server.url) !== session.serverUrl
        )
            throw invalidSetup()
    }

    private async readStoredCredential(
        toolsetId: string,
        serverName: string,
        subject: OAuthSubject,
        serverUrl: string
    ) {
        const credential = await this.loadCredential(toolsetId, serverName, subject)
        if (!credential) return undefined
        const payload = await this.payloadForServer(credential, requireHttpUrl(serverUrl))
        return payload ? { credential, payload } : undefined
    }

    private async readSessionCredential(session: McpConsumerOAuthSession) {
        const stored = await this.readStoredCredential(
            session.toolsetId,
            session.serverName,
            { type: session.subjectType, id: session.subjectId },
            session.serverUrl
        )
        if (!session.stateHash && session.id !== stored?.credential.id) return undefined
        return stored
    }

    private loadCredential(toolsetId: string, serverName: string, subject: OAuthSubject, tx?: EntityManager) {
        const repository = tx ? tx.getRepository(McpConsumerOAuthCredential) : this.credentialRepository
        const query = repository
            .createQueryBuilder('credential')
            .addSelect('credential.credentialCiphertext')
            .where('credential.toolsetId = :toolsetId', { toolsetId })
            .andWhere('credential.serverName = :serverName', { serverName })
            .andWhere('credential.subjectType = :subjectType', { subjectType: subject.type })
            .andWhere('credential.subjectId = :subjectId', { subjectId: subject.id })
        if (tx) query.setLock('pessimistic_write')
        return query.getOne()
    }

    private async payloadForServer(
        credential: McpConsumerOAuthCredential,
        serverUrl: string,
        sessions = this.sessionRepository
    ) {
        if (!credential.credentialCiphertext) return undefined
        const payload = parseStoredCredential(credential.credentialCiphertext, this.encryptionKey)
        if (payload.serverUrl !== undefined) return payload.serverUrl === serverUrl ? payload : undefined

        // Legacy ciphertext did not include the destination. Only trust unambiguous prior consent.
        const { tenantId, organizationId, workspaceId, toolsetId, serverName, subjectType, subjectId, connectedAt } =
            credential
        if (!connectedAt) return undefined
        const history = await sessions.find({
            where: {
                tenantId,
                organizationId,
                workspaceId,
                toolsetId,
                serverName,
                subjectType,
                subjectId,
                consumedAt: Not(IsNull()),
                createdAt: LessThanOrEqual(connectedAt)
            },
            select: { serverUrl: true }
        })
        return history.length && history.every((entry) => entry.serverUrl === serverUrl) ? payload : undefined
    }

    private async saveCredential(
        session: McpConsumerOAuthSession,
        change: { clientInformation: OAuthClientInformationFull } | { tokens: OAuthTokens }
    ) {
        const { tenantId, organizationId, workspaceId, toolsetId, serverName, subjectType, subjectId } = session
        const serverUrl = requireHttpUrl(session.serverUrl)
        await this.sessionRepository.manager.transaction(async (tx) => {
            if (session.stateHash) {
                const live = await tx.findOne(McpConsumerOAuthSession, {
                    where: { id: session.id, stateHash: session.stateHash },
                    lock: { mode: 'pessimistic_write' }
                })
                if (!live || live.expiresAt <= new Date() || live.serverUrl !== serverUrl) throw invalidSetup()
                await this.assertSessionTarget(live, tx)
            }

            const existing = await this.loadCredential(toolsetId, serverName, { type: subjectType, id: subjectId }, tx)
            const previous = existing
                ? await this.payloadForServer(existing, serverUrl, tx.getRepository(McpConsumerOAuthSession))
                : undefined
            // Runtime refreshes have no authorization session and may only update the original row.
            if (!session.stateHash && (!previous || session.id !== existing?.id)) throw invalidSetup()

            const credential =
                existing ??
                this.credentialRepository.create({
                    tenantId,
                    organizationId,
                    workspaceId,
                    toolsetId,
                    serverName,
                    subjectType,
                    subjectId
                })
            const payload: StoredOAuthCredential = { ...previous, version: 1, serverUrl, ...change }
            if ('tokens' in change && !change.tokens.refresh_token && previous?.tokens?.refresh_token) {
                payload.tokens = { ...change.tokens, refresh_token: previous.tokens.refresh_token }
            }
            credential.credentialCiphertext = encryptSecret(JSON.stringify(payload), this.encryptionKey)
            credential.scopes = session.scopes ?? null
            if ('tokens' in change) {
                credential.expiresAt = change.tokens.expires_in
                    ? new Date(Date.now() + change.tokens.expires_in * 1000)
                    : null
                credential.connectedAt = new Date()
            } else if (!previous?.tokens) {
                credential.connectedAt = null
                credential.expiresAt = null
            }
            credential.lastError = null
            await tx.save(McpConsumerOAuthCredential, credential)
        })
    }

    private findSession(state: string) {
        return this.sessionRepository.findOne({ where: { stateHash: hashState(state) } })
    }

    private async consumeSession(session: McpConsumerOAuthSession) {
        session.consumedAt = new Date()
        session.codeVerifierCiphertext = null
        await this.sessionRepository.update(
            { id: session.id },
            { consumedAt: session.consumedAt, codeVerifierCiphertext: null, authorizationUrl: null }
        )
    }
}

class PersistentOAuthProvider implements OAuthClientProvider {
    authorizationUrl?: string

    constructor(
        private readonly service: McpConsumerOAuthService,
        private readonly context: {
            state?: string
            session: McpConsumerOAuthSession
            redirectUri: string
            scopes?: string[]
        }
    ) {}

    get redirectUrl() {
        return this.context.redirectUri
    }

    get clientMetadata() {
        return OAuthClientMetadataSchema.parse({
            redirect_uris: [this.context.redirectUri],
            token_endpoint_auth_method: 'none',
            grant_types: ['authorization_code', 'refresh_token'],
            response_types: ['code'],
            client_name: 'Xpert MCP Consumer',
            scope: this.context.scopes?.join(' ')
        })
    }

    state() {
        return this.context.state ?? randomBytes(32).toString('base64url')
    }

    private requiresConnector = false

    async saveDiscoveryState({ authorizationServerMetadata }: OAuthDiscoveryState) {
        this.requiresConnector = !!authorizationServerMetadata && !authorizationServerMetadata.registration_endpoint
    }

    async clientInformation() {
        const existing = await this.service.clientInformation(this.context.session)
        // Keep previously registered clients usable. Only Connectors can supply pre-registered credentials.
        if (!existing && this.requiresConnector) throw new McpConnectorRequiredError()
        return existing
    }

    saveClientInformation(clientInformation: OAuthClientInformationFull) {
        return this.service.saveClientInformation({
            session: this.context.session,
            clientInformation
        })
    }

    tokens() {
        return this.service.tokens(this.context.session)
    }

    saveTokens(tokens: OAuthTokens) {
        return this.service.saveTokens({
            session: this.context.session,
            tokens
        })
    }

    async redirectToAuthorization(authorizationUrl: URL) {
        this.authorizationUrl = normalizeTrustedUrl(authorizationUrl.toString(), 'MCP OAuth').toString()
        if (!this.context.state) {
            throw new McpConsumerOAuthAuthorizationRequiredError(
                this.context.session.toolsetId,
                this.context.session.serverName,
                this.authorizationUrl
            )
        }
        await this.service.saveAuthorizationUrl(this.context.session, this.authorizationUrl)
    }

    saveCodeVerifier(codeVerifier: string) {
        if (!this.context.state) {
            throw new McpConsumerOAuthAuthorizationRequiredError(
                this.context.session.toolsetId,
                this.context.session.serverName
            )
        }
        return this.service.saveCodeVerifier(this.context.session, codeVerifier)
    }

    codeVerifier() {
        return this.service.codeVerifier(this.context.session)
    }
}

export class McpConsumerOAuthAuthorizationRequiredError extends Error {
    constructor(
        readonly toolsetId: string,
        readonly serverName: string,
        readonly authorizationUrl?: string
    ) {
        super(`MCP OAuth authorization is required for '${serverName}'`)
    }
}

function readMcpServers(toolset: Pick<IXpertToolset, 'schema'>) {
    if (!toolset.schema) throw new BadRequestException('MCP toolset schema is empty')
    let schema: unknown
    try {
        schema = JSON.parse(toolset.schema)
    } catch {
        throw new BadRequestException('MCP toolset schema is invalid')
    }
    if (typeof schema !== 'object' || schema === null || Array.isArray(schema)) {
        throw new BadRequestException('MCP toolset schema is invalid')
    }
    const servers = Reflect.get(schema, 'servers') ?? Reflect.get(schema, 'mcpServers')
    if (typeof servers !== 'object' || servers === null || Array.isArray(servers)) {
        throw new BadRequestException('MCP toolset does not define servers')
    }
    return servers
}

function readMcpServer(toolset: Pick<IXpertToolset, 'schema'>, serverName: string): TMCPServer {
    const servers = readMcpServers(toolset)
    if (!Object.hasOwn(servers, serverName)) throw invalidSetup()
    const server = Reflect.get(servers, serverName)
    if (typeof server !== 'object' || server === null || Array.isArray(server)) {
        throw new BadRequestException(`MCP server '${serverName}' was not found`)
    }
    return server as TMCPServer
}

function resolveSubject(
    authConfig: Extract<TMcpConsumerAuth, { type: 'oauth' }>,
    userId?: string,
    organizationId?: string | null
) {
    if (authConfig.binding === 'organization') {
        if (!organizationId) throw new BadRequestException('Organization-bound MCP OAuth requires an organization')
        return { type: 'organization' as const, id: organizationId }
    }
    if (!userId) throw new BadRequestException('User-bound MCP OAuth requires an authenticated user')
    return { type: 'user' as const, id: userId }
}

function requireHttpUrl(value?: string) {
    if (!value) throw new BadRequestException('MCP OAuth requires a server URL')
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new BadRequestException('MCP OAuth requires an HTTP or HTTPS URL')
    }
    if (url.username || url.password) throw new BadRequestException('MCP OAuth URLs cannot contain credentials')
    return url.toString()
}

function hashState(state: string) {
    return (state.startsWith('setup.') ? 'setup:' : '') + createHash('sha256').update(state).digest('hex')
}

function parseStoredCredential(ciphertext: string, encryptionKey: string): StoredOAuthCredential {
    const parsed: unknown = JSON.parse(decryptSecret(ciphertext, encryptionKey))
    if (
        typeof parsed !== 'object' ||
        parsed === null ||
        Array.isArray(parsed) ||
        Reflect.get(parsed, 'version') !== 1
    ) {
        throw new Error('Stored MCP OAuth credential is invalid')
    }
    const serverUrl = Reflect.get(parsed, 'serverUrl')
    if (serverUrl !== undefined && typeof serverUrl !== 'string') throw invalidSetup()
    const client = Reflect.get(parsed, 'clientInformation')
    const tokens = Reflect.get(parsed, 'tokens')
    return {
        version: 1,
        serverUrl,
        ...(client === undefined ? {} : { clientInformation: OAuthClientInformationSchema.parse(client) }),
        ...(tokens === undefined ? {} : { tokens: OAuthTokensSchema.parse(tokens) })
    }
}

function hasUsableTokens(credential?: McpConsumerOAuthCredential | null) {
    return (
        !!credential?.connectedAt &&
        (!credential.expiresAt || credential.expiresAt.getTime() > Date.now() + OAUTH_EXPIRY_SKEW_MS)
    )
}

function toStatus(credential: McpConsumerOAuthCredential): McpConsumerOAuthStatus {
    if (credential.lastError) {
        return { status: 'error', message: credential.lastError, scopes: credential.scopes ?? undefined }
    }
    return {
        status: hasUsableTokens(credential) ? 'connected' : 'expired',
        expiresAt: credential.expiresAt?.toISOString() ?? null,
        scopes: credential.scopes ?? undefined
    }
}

function runtimeSessionForCredential(credential: McpConsumerOAuthCredential, serverUrl: string) {
    return {
        id: credential.id,
        tenantId: credential.tenantId,
        organizationId: credential.organizationId,
        workspaceId: credential.workspaceId,
        toolsetId: credential.toolsetId,
        serverName: credential.serverName,
        subjectType: credential.subjectType,
        subjectId: credential.subjectId,
        userId: credential.subjectType === 'user' ? credential.subjectId : credential.createdById,
        serverUrl,
        redirectUri: 'http://localhost/mcp-oauth/runtime',
        stateHash: '',
        expiresAt: new Date(Date.now() + OAUTH_STATE_TTL_MS),
        createdAt: new Date(),
        updatedAt: new Date()
    } as McpConsumerOAuthSession
}

function guardedConsumerFetch(url: string | URL, init: RequestInit = {}) {
    return guardedOAuthFetch(url, 'MCP OAuth', { ...init, signal: init.signal ?? AbortSignal.timeout(15000) })
}

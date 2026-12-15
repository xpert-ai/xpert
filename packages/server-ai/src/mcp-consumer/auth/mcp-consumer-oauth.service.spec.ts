import { FindOperator, type ObjectLiteral, type Repository } from 'typeorm'
import * as network from '../../mcp/oauth-network'
import { MCPServerType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { McpConsumerOAuthCredential } from './mcp-consumer-oauth-credential.entity'
import { McpConsumerOAuthSession } from './mcp-consumer-oauth-session.entity'
import { McpConsumerOAuthService } from './mcp-consumer-oauth.service'
import { oauthRevision } from '../upgrade/fingerprint'
import { resolveMcpConsumerAuthProvider } from './mcp-consumer-auth.registry'
import { XpertToolset } from '../../xpert-toolset/xpert-toolset.entity'
import { XpertWorkspaceAccessService } from '../../xpert-workspace/workspace-access.service'

describe('McpConsumerOAuthService', () => {
    afterEach(() => jest.restoreAllMocks())

    it('requires a Connector for pre-registration and keeps dynamic and stored clients working', async () => {
        const serverUrl = 'https://service.example.test/mcp'
        const issuer = 'https://login.example.test/'
        const redirectUri = 'https://platform.example.test/callback'
        let allowRegistration = false
        const metadata = {
            issuer,
            authorization_endpoint: issuer + 'authorize',
            token_endpoint: issuer + 'token',
            response_types_supported: ['code'],
            code_challenge_methods_supported: ['S256']
        }
        const fetch = jest.spyOn(network, 'guardedOAuthFetch').mockImplementation(async (url) => {
            if (String(url).includes('oauth-protected-resource'))
                return Response.json({ resource: serverUrl, authorization_servers: [issuer] })
            if (String(url) === issuer + 'register')
                return Response.json({ client_id: 'dynamic-client', redirect_uris: [redirectUri] })
            return Response.json(
                allowRegistration ? { ...metadata, registration_endpoint: issuer + 'register' } : metadata
            )
        })
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('organization')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
        const server = { type: 'http', url: serverUrl, auth: { type: 'oauth', binding: 'organization' } }
        const toolsets = memoryRepository<XpertToolset>([
            {
                id: 'service',
                tenantId: 'tenant',
                organizationId: 'organization',
                workspaceId: 'space',
                schema: JSON.stringify({ mcpServers: { example: server } })
            } as XpertToolset
        ])
        const credentials = memoryRepository<McpConsumerOAuthCredential>()
        const sessions = memoryRepository<McpConsumerOAuthSession>()
        mockTransaction(sessions.repository, credentials.repository, toolsets.repository)
        const service = new McpConsumerOAuthService(
            credentials.repository,
            sessions.repository,
            toolsets.repository,
            Object.assign(Object.create(null), { assertCanManage: jest.fn(), assertCanRead: jest.fn() })
        )
        const input = {
            workspaceId: 'space',
            serverName: 'example',
            toolsetId: 'service',
            redirectUri
        }
        await expect(service.begin(input)).rejects.toMatchObject({ response: { code: 'client_required' } })
        expect(fetch.mock.calls.every(([url]) => String(url).includes('/.well-known/'))).toBe(true)
        expect(credentials.items).toHaveLength(0)
        expect(sessions.items).toMatchObject([
            { consumedAt: expect.any(Date), authorizationUrl: null, codeVerifierCiphertext: null }
        ])
        await expect(service.status(input)).resolves.toEqual({ status: 'disconnected' })

        allowRegistration = true
        const redirect = new URL((await service.begin(input)).authorizationUrl)
        expect(redirect.origin).toBe(new URL(issuer).origin)
        expect(redirect.searchParams.get('client_id')).toBe('dynamic-client')
        expect(redirect.searchParams.get('code_challenge_method')).toBe('S256')
        await expect(service.status(input)).resolves.toMatchObject({
            status: 'pending',
            authorizationUrl: redirect.href
        })

        allowRegistration = false
        const reused = new URL((await service.begin(input)).authorizationUrl)
        expect(reused.searchParams.get('client_id')).toBe('dynamic-client')
        expect(fetch.mock.calls.filter(([url]) => String(url) === issuer + 'register')).toHaveLength(1)
    })

    it('encrypts tokens, preserves refresh tokens, and resolves a user-bound runtime provider', async () => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant-1')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user-1')
        const credentials = memoryRepository<McpConsumerOAuthCredential>()
        const sessions = memoryRepository<McpConsumerOAuthSession>()
        const toolsets = memoryRepository<XpertToolset>([
            {
                id: 'toolset-1',
                tenantId: 'tenant-1',
                organizationId: 'org-1',
                workspaceId: 'workspace-1',
                name: 'Generic MCP',
                type: 'mcp',
                schema: JSON.stringify({
                    servers: {
                        generic: {
                            type: 'http',
                            url: 'https://mcp.example.test/rpc',
                            auth: { type: 'oauth', binding: 'user', scopes: ['tools:read'] }
                        }
                    }
                })
            } as XpertToolset
        ])
        const workspaceAccess = {
            assertCanRead: jest.fn().mockResolvedValue(undefined),
            assertCanManage: jest.fn().mockResolvedValue(undefined)
        } as unknown as XpertWorkspaceAccessService
        const service = new McpConsumerOAuthService(
            credentials.repository,
            sessions.repository,
            toolsets.repository,
            workspaceAccess
        )
        mockTransaction(sessions.repository, credentials.repository, toolsets.repository)
        const session = sessions.repository.create({
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            workspaceId: 'workspace-1',
            toolsetId: 'toolset-1',
            serverName: 'generic',
            subjectType: 'user',
            subjectId: 'user-1',
            userId: 'user-1',
            serverUrl: 'https://mcp.example.test/rpc',
            redirectUri: 'https://xpert.example.test/api/xpert-toolset/mcp-consumer/oauth/callback',
            stateHash: 'state',
            expiresAt: new Date(Date.now() + 60_000)
        })
        await sessions.repository.save(session)

        await service.saveClientInformation({
            session,
            clientInformation: {
                client_id: 'client-1',
                redirect_uris: [session.redirectUri]
            }
        })
        await service.saveTokens({
            session,
            tokens: {
                access_token: 'access-secret-1',
                refresh_token: 'refresh-secret-1',
                token_type: 'Bearer',
                expires_in: 3600
            }
        })
        await service.saveTokens({
            session,
            tokens: {
                access_token: 'access-secret-2',
                token_type: 'Bearer',
                expires_in: 3600
            }
        })

        const saved = credentials.items[0]
        expect(saved.credentialCiphertext).toEqual(expect.any(String))
        expect(saved.credentialCiphertext).not.toContain('access-secret-2')
        await expect(service.tokens(session)).resolves.toEqual(
            expect.objectContaining({
                access_token: 'access-secret-2',
                refresh_token: 'refresh-secret-1'
            })
        )

        service.onModuleInit()
        const provider = await resolveMcpConsumerAuthProvider({
            toolset: toolsets.items[0],
            serverName: 'generic',
            server: {
                type: MCPServerType.HTTP,
                url: 'https://mcp.example.test/rpc',
                auth: { type: 'oauth', binding: 'user', scopes: ['tools:read'] }
            },
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            userId: 'user-1'
        })
        await expect(provider?.tokens()).resolves.toEqual(expect.objectContaining({ access_token: 'access-secret-2' }))
        service.onModuleDestroy()
    })

    it('maps the runtime toolset name to the unnamed server and never uses another member’s credential', async () => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        const actor = jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('alice')
        const server = {
            type: MCPServerType.HTTP,
            url: 'https://example.test/mcp',
            auth: { type: 'oauth' as const, binding: 'user' as const }
        }
        const toolsets = memoryRepository<XpertToolset>()
        const saved = await toolsets.repository.save(
            toolsets.repository.create({
                id: 'id',
                workspaceId: 'w',
                name: 'Docs',
                organizationId: 'org',
                tenantId: 'tenant',
                schema: JSON.stringify({ mcpServers: { '': server } })
            })
        )
        const credentials = memoryRepository<McpConsumerOAuthCredential>()
        const sessions = memoryRepository<McpConsumerOAuthSession>()
        const access = Object.assign(Object.create(XpertWorkspaceAccessService.prototype), {
            assertCanRead: jest.fn(),
            assertCanRun: jest.fn().mockResolvedValue({ workspace: { organizationId: 'org' } }),
            getCapabilities: jest.fn().mockResolvedValue({ canRun: true, canRead: false, canWrite: false }),
            assertCanManage: jest.fn()
        })
        const service = new McpConsumerOAuthService(
            credentials.repository,
            sessions.repository,
            toolsets.repository,
            access
        )
        mockTransaction(sessions.repository, credentials.repository, toolsets.repository)
        const session = sessions.repository.create({
            tenantId: 'tenant',
            organizationId: 'org',
            workspaceId: 'w',
            toolsetId: 'id',
            serverName: '',
            subjectType: 'user',
            subjectId: 'alice',
            userId: 'alice',
            serverUrl: server.url,
            expiresAt: new Date(Date.now() + 60_000),
            stateHash: 'state'
        })
        await sessions.repository.save(session)
        await service.saveTokens({
            session,
            tokens: { access_token: 'private', token_type: 'Bearer', expires_in: 3600 }
        })
        service.onModuleInit()
        try {
            const request = {
                toolset: saved,
                server,
                serverName: 'Docs',
                tenantId: 'tenant',
                organizationId: 'org',
                userId: 'alice'
            }
            const provider = await resolveMcpConsumerAuthProvider(request)
            expect((await provider?.tokens())?.access_token).toEqual('private')
            await expect(
                resolveMcpConsumerAuthProvider({ ...request, server: { ...server, url: 'https://elsewhere.test' } })
            ).rejects.toThrow()
            const memberAuth = { workspaceId: 'w', toolsetId: 'id', serverName: '', redirectUri: 'https://test.local' }
            const approved = { ...memberAuth, revision: oauthRevision('id', '', server) }
            await expect(service.begin(approved, true)).resolves.toMatchObject({ status: 'connected' })
            const changed = { ...server, auth: { ...server.auth, scopes: ['new-scope'] } }
            saved.schema = JSON.stringify({ mcpServers: { '': changed } })
            await expect(service.begin(approved, true)).rejects.toMatchObject({ response: { code: 'consent_changed' } })
            saved.schema = JSON.stringify({ mcpServers: { '': server } })
            await expect(service.begin(memberAuth, true)).resolves.toMatchObject({ status: 'connected' })
            expect(access.assertCanRun).toHaveBeenCalledWith('w')
            expect(access.assertCanManage).not.toHaveBeenCalled()
            await expect(service.status(memberAuth, true)).resolves.toMatchObject({ status: 'connected' })
            expect(access.getCapabilities).toHaveBeenCalledWith(expect.anything(), { includePublishedRunAccess: false })
            access.getCapabilities.mockResolvedValueOnce({ canRun: false })
            await expect(service.status(memberAuth, true)).rejects.toThrow()
            access.assertCanRun.mockRejectedValueOnce(new Error('access withdrawn'))
            await expect(service.begin(memberAuth, true)).rejects.toThrow('access withdrawn')
            const moved = { ...server, url: 'https://example.test/other' }
            saved.schema = JSON.stringify({ mcpServers: { '': moved } })
            await expect(service.status(memberAuth, true)).resolves.toEqual({ status: 'disconnected' })
            await expect(resolveMcpConsumerAuthProvider({ ...request, server: moved })).rejects.toThrow(
                'authorization is required'
            )
            saved.schema = JSON.stringify({ mcpServers: { '': server } })
            actor.mockReturnValue('bob')
            await expect(resolveMcpConsumerAuthProvider({ ...request, userId: 'bob' })).rejects.toThrow()
            const input = { workspaceId: 'w', toolsetId: 'id', serverName: '' }
            await expect(service.status(input)).resolves.toMatchObject({ status: 'disconnected' })
            await service.disconnect(input, true)
            expect(credentials.items).toHaveLength(1)
            expect(access.assertCanRun).toHaveBeenCalledWith('w')
            saved.schema = JSON.stringify({
                mcpServers: { '': { ...server, auth: { type: 'oauth', binding: 'organization' } } }
            })
            await expect(service.disconnect(input, true)).rejects.toThrow()
            await expect(service.begin({ ...input, redirectUri: 'https://test.local' }, true)).rejects.toThrow()
            expect(credentials.items).toHaveLength(1)
        } finally {
            service.onModuleDestroy()
        }
    })

    it('stores the PKCE verifier encrypted and consumes it after callback use', async () => {
        const credentials = memoryRepository<McpConsumerOAuthCredential>()
        const sessions = memoryRepository<McpConsumerOAuthSession>()
        const service = new McpConsumerOAuthService(
            credentials.repository,
            sessions.repository,
            memoryRepository<XpertToolset>().repository,
            { assertCanRead: jest.fn(), assertCanManage: jest.fn() } as unknown as XpertWorkspaceAccessService
        )
        const session = await sessions.repository.save(
            sessions.repository.create({
                tenantId: 'tenant-1',
                workspaceId: 'workspace-1',
                toolsetId: 'toolset-1',
                serverName: 'generic',
                subjectType: 'user',
                subjectId: 'user-1',
                userId: 'user-1',
                serverUrl: 'https://mcp.example.test/rpc',
                redirectUri: 'https://xpert.example.test/callback',
                stateHash: 'state',
                expiresAt: new Date(Date.now() + 60_000)
            })
        )

        await service.saveCodeVerifier(session, 'pkce-plain-secret')
        expect(session.codeVerifierCiphertext).not.toContain('pkce-plain-secret')
        await expect(service.codeVerifier(session)).resolves.toBe('pkce-plain-secret')
    })
})

function memoryRepository<TEntity extends ObjectLiteral>(initial: TEntity[] = []) {
    const items = [...initial]
    let nextId = items.length + 1
    const repository = {
        create(input: Partial<TEntity>) {
            return input as TEntity
        },
        async save(entity: TEntity) {
            if (!Reflect.get(entity, 'id')) Reflect.set(entity, 'id', `entity-${nextId++}`)
            if (!Reflect.get(entity, 'createdAt')) Reflect.set(entity, 'createdAt', new Date())
            Reflect.set(entity, 'updatedAt', new Date())
            if (!items.includes(entity)) items.push(entity)
            return entity
        },
        async findOne(options: { where?: object; order?: object }) {
            const matches = items.filter((item) => matchesWhere(item, options.where))
            return matches.at(-1) ?? null
        },
        async find(options: { where?: object }) {
            return items.filter((item) => matchesWhere(item, options.where))
        },
        async update(where: object, patch: Partial<TEntity>) {
            const matches = items.filter((item) => matchesWhere(item, where))
            for (const item of matches) Object.assign(item, patch)
            return { affected: matches.length, raw: [] }
        },
        async delete(where: object) {
            for (let index = items.length - 1; index >= 0; index -= 1) {
                if (matchesWhere(items[index], where)) items.splice(index, 1)
            }
            return { affected: 1, raw: [] }
        },
        createQueryBuilder() {
            const filters: object[] = []
            const builder = {
                addSelect: () => builder,
                setLock: () => builder,
                where: (_query: string, values: object) => {
                    filters.push(values)
                    return builder
                },
                andWhere: (_query: string, values: object) => {
                    filters.push(values)
                    return builder
                },
                getOne: async () => items.find((item) => filters.every((filter) => matchesWhere(item, filter))) ?? null
            }
            return builder
        }
    } as unknown as Repository<TEntity>
    return { items, repository }
}

function matchesWhere(value: object, where?: object) {
    if (!where) return true
    return Object.keys(where).every((key) => {
        const expected = Reflect.get(where, key)
        if (expected instanceof FindOperator && expected.type === 'isNull') return Reflect.get(value, key) == null
        return Reflect.get(value, key) === expected
    })
}

function mockTransaction(
    sessions: Repository<McpConsumerOAuthSession>,
    credentials: Repository<McpConsumerOAuthCredential>,
    toolsets: Repository<XpertToolset>
) {
    const tx = {
        findOne: (_entity: typeof McpConsumerOAuthSession, options: { where: { id: string; stateHash: string } }) =>
            sessions.findOne(options),
        getRepository: (
            entity: typeof McpConsumerOAuthSession | typeof McpConsumerOAuthCredential | typeof XpertToolset
        ) => {
            if (entity === XpertToolset) return toolsets
            return entity === McpConsumerOAuthSession ? sessions : credentials
        },
        save: (_entity: typeof McpConsumerOAuthCredential, value: McpConsumerOAuthCredential) =>
            credentials.save(value),
        delete: (
            entity: typeof McpConsumerOAuthSession | typeof McpConsumerOAuthCredential | typeof XpertToolset,
            where: { toolsetId: string }
        ) => (entity === McpConsumerOAuthSession ? sessions.delete(where) : credentials.delete(where))
    }
    Object.assign(sessions, { manager: { transaction: (run: (manager: typeof tx) => Promise<void>) => run(tx) } })
}

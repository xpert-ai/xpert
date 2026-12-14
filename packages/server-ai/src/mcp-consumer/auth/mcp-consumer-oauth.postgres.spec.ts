import { randomUUID } from 'node:crypto'
import { auth } from '@modelcontextprotocol/sdk-oauth/client/auth.js'
import { BadRequestException } from '@nestjs/common'
import { MCPServerType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { environment } from '@xpert-ai/server-config'
import { encryptSecret } from '@xpert-ai/server-core'
import { EntitySchema } from 'typeorm'
import { mcpTestDatabase } from '../../mcp-publication/testing/database'
import { principal, publication } from '../../mcp-publication/testing/fixtures'
import { XpertToolset } from '../../xpert-toolset/xpert-toolset.entity'
import { XpertWorkspaceAccessService } from '../../xpert-workspace/workspace-access.service'
import { resolveMcpConsumerAuthProvider } from './mcp-consumer-auth.registry'
import { McpConsumerOAuthCredential } from './mcp-consumer-oauth-credential.entity'
import { McpConsumerOAuthSession } from './mcp-consumer-oauth-session.entity'
import { McpConsumerOAuthAuthorizationRequiredError, McpConsumerOAuthService } from './mcp-consumer-oauth.service'

jest.mock('@modelcontextprotocol/sdk-oauth/client/auth.js', () => ({ auth: jest.fn() }))

const url = process.env.XPERT_PAUSE_TEST_DATABASE_URL
const integration = url ? describe : describe.skip

integration('MCP OAuth credential lifetime', () => {
    let database: Awaited<ReturnType<typeof mcpTestDatabase>>
    let service: McpConsumerOAuthService
    const { tenantId, organizationId } = publication()
    const userId = principal().subjectId
    const redirectUri = 'https://app.example.test/callback'
    const server = {
        type: MCPServerType.HTTP,
        url: 'https://docs.example.test/mcp',
        auth: { type: 'oauth' as const, binding: 'user' as const }
    }
    const moved = { ...server, url: 'https://new.example.test/mcp' }
    const tokens = { access_token: 'first', refresh_token: 'refresh', token_type: 'Bearer' }
    let input: { toolsetId: string; workspaceId: string; serverName: string; redirectUri: string }

    beforeAll(async () => {
        database = await mcpTestDatabase(url, [
            McpConsumerOAuthCredential,
            McpConsumerOAuthSession,
            new EntitySchema<XpertToolset>({
                name: 'XpertToolset',
                target: XpertToolset,
                tableName: 'xpert_toolset',
                columns: {
                    id: { type: 'uuid', primary: true },
                    workspaceId: { type: 'uuid' },
                    tenantId: { type: 'uuid' },
                    organizationId: { type: 'uuid' },
                    schema: { type: 'text' }
                }
            })
        ])
        const access = Object.assign(Object.create(XpertWorkspaceAccessService.prototype), {
            assertCanWrite: jest.fn().mockResolvedValue({ workspace: { tenantId, organizationId } }),
            assertCanRun: jest.fn().mockResolvedValue({ workspace: { organizationId } }),
            getCapabilities: jest.fn().mockResolvedValue({ canRun: true })
        })
        service = new McpConsumerOAuthService(
            database.db.getRepository(McpConsumerOAuthCredential),
            database.db.getRepository(McpConsumerOAuthSession),
            database.db.getRepository(XpertToolset),
            access
        )
        service.onModuleInit()
    })

    afterAll(async () => {
        service?.onModuleDestroy()
        await database?.close()
    })

    beforeEach(async () => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(organizationId)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(userId)
        input = { workspaceId: randomUUID(), toolsetId: randomUUID(), serverName: '', redirectUri }
        await saveTarget(server)
    })

    afterEach(() => {
        jest.restoreAllMocks()
        jest.mocked(auth).mockReset()
    })

    async function saveTarget(target: typeof server) {
        await database.db.getRepository(XpertToolset).save({
            id: input.toolsetId,
            workspaceId: input.workspaceId,
            tenantId,
            organizationId,
            schema: JSON.stringify({ mcpServers: { '': target } })
        })
    }

    function runtime(target = server) {
        return resolveMcpConsumerAuthProvider({
            tenantId,
            organizationId,
            userId,
            toolset: { id: input.toolsetId, workspaceId: input.workspaceId },
            serverName: '',
            server: target
        })
    }

    async function begin() {
        let state = ''
        jest.mocked(auth).mockImplementationOnce(async (provider) => {
            state = await provider.state()
            await provider.saveCodeVerifier('verifier')
            await provider.redirectToAuthorization(new URL('https://login.example.test/authorize'))
            return 'REDIRECT' as const
        })
        await expect(service.begin(input, true)).resolves.toMatchObject({ status: 'pending' })
        return { state, code: 'code' }
    }

    async function connect(accessToken = 'first') {
        const callback = await begin()
        jest.mocked(auth).mockImplementationOnce(async (provider) => {
            expect(await provider.codeVerifier()).toBe('verifier')
            await provider.saveClientInformation({ client_id: 'client', redirect_uris: [redirectUri] })
            await provider.saveTokens({ ...tokens, access_token: accessToken })
            return 'AUTHORIZED' as const
        })
        await service.complete(callback)
        await expect(service.status(input, true)).resolves.toMatchObject({ status: 'connected' })
    }

    it('requires fresh credentials for the new target, without carrying client or refresh secrets across', async () => {
        await connect()
        const old = await runtime()
        await saveTarget(moved)
        await expect(service.status(input, true)).resolves.toEqual({ status: 'disconnected' })
        await expect(runtime(moved)).rejects.toThrow(McpConsumerOAuthAuthorizationRequiredError)
        jest.mocked(auth).mockImplementationOnce(async (provider) => {
            expect(await provider.tokens()).toBeUndefined()
            expect(await provider.clientInformation()).toBeUndefined()
            await provider.saveClientInformation({ client_id: 'other', redirect_uris: [redirectUri] })
            expect(await provider.tokens()).toBeUndefined()
            await provider.saveTokens({ access_token: 'new', token_type: 'Bearer' })
            return 'AUTHORIZED' as const
        })
        await expect(service.begin(input, true)).resolves.toMatchObject({ status: 'connected' })
        await expect(old.saveTokens(tokens)).rejects.toThrow(BadRequestException)
        const current = await runtime(moved)
        expect(await current.tokens()).toEqual({ access_token: 'new', token_type: 'Bearer' })
        expect(await current.clientInformation()).toMatchObject({ client_id: 'other' })
    })

    it('hides pending consent and rejects the old callback when the configured URL changes', async () => {
        const callback = await begin()
        await saveTarget(moved)
        await expect(service.status(input, true)).resolves.toEqual({ status: 'disconnected' })
        await expect(service.complete(callback)).rejects.toThrow(BadRequestException)
        expect(auth).toHaveBeenCalledTimes(1)
    })

    it('rejects a write if the destination changes during the token exchange', async () => {
        const callback = await begin()
        jest.mocked(auth).mockImplementationOnce(async (provider) => {
            await saveTarget(moved)
            await provider.saveTokens(tokens)
            return 'AUTHORIZED' as const
        })
        await expect(service.complete(callback)).rejects.toThrow(BadRequestException)
        expect(
            await database.db.getRepository(McpConsumerOAuthCredential).countBy({ toolsetId: input.toolsetId })
        ).toBe(0)
    })

    it('revokes an already claimed callback and cannot recreate the session or credential', async () => {
        const callback = await begin()
        jest.mocked(auth).mockImplementationOnce(async (provider) => {
            await service.disconnect(input, true)
            await expect(provider.saveCodeVerifier('late')).rejects.toThrow(BadRequestException)
            await expect(provider.redirectToAuthorization(new URL('https://login.example.test/late'))).rejects.toThrow(
                BadRequestException
            )
            await provider.saveTokens(tokens)
            return 'AUTHORIZED' as const
        })
        await expect(service.complete(callback)).rejects.toThrow(BadRequestException)
        await expect(service.complete(callback)).rejects.toThrow(BadRequestException)
        expect(auth).toHaveBeenCalledTimes(2)
        await expect(service.status(input, true)).resolves.toEqual({ status: 'disconnected' })
        const scope = { toolsetId: input.toolsetId }
        expect(await database.db.getRepository(McpConsumerOAuthSession).countBy(scope)).toBe(0)
        expect(await database.db.getRepository(McpConsumerOAuthCredential).countBy(scope)).toBe(0)
    })

    it('prevents late runtime refresh from recreating or overwriting a later authorization', async () => {
        await connect()
        const old = await runtime()
        await old.saveTokens({ access_token: 'refreshed', token_type: 'Bearer' })
        expect(await old.tokens()).toMatchObject({ access_token: 'refreshed', refresh_token: 'refresh' })
        await service.disconnect(input, true)
        await expect(old.saveTokens(tokens)).rejects.toThrow(BadRequestException)
        await connect('reconnected')
        await expect(old.saveTokens(tokens)).rejects.toThrow(BadRequestException)
        expect(await old.tokens()).toBeUndefined()
        expect(await (await runtime()).tokens()).toMatchObject({ access_token: 'reconnected' })
    })

    it('retains the destination after setup discards a confirmed draft session', async () => {
        jest.mocked(auth).mockImplementationOnce(async (provider) => {
            await provider.saveTokens(tokens)
            return 'AUTHORIZED' as const
        })
        const draft = await service.beginDraft(input.workspaceId, { url: server.url, binding: 'user' }, redirectUri)
        input.toolsetId = draft.toolsetId
        await expect(service.draftStatus(input.workspaceId, input.toolsetId)).resolves.toMatchObject({
            status: 'connected'
        })
        await saveTarget(server)
        await database.db.getRepository(McpConsumerOAuthSession).delete({ toolsetId: input.toolsetId })
        expect(await (await runtime()).tokens()).toMatchObject(tokens)
        await saveTarget(moved)
        await expect(runtime(moved)).rejects.toThrow(McpConsumerOAuthAuthorizationRequiredError)
    })

    it('accepts a legacy credential only when its authorization history identifies the same target', async () => {
        await connect()
        const scope = { toolsetId: input.toolsetId }
        await database.db.getRepository(McpConsumerOAuthCredential).update(scope, {
            credentialCiphertext: encryptSecret(
                JSON.stringify({ version: 1, tokens }),
                environment.secretsEncryptionKey
            )
        })
        await expect(service.status(input, true)).resolves.toMatchObject({ status: 'connected' })
        expect(await (await runtime()).tokens()).toMatchObject(tokens)
        await saveTarget(moved)
        await expect(service.status(input, true)).resolves.toEqual({ status: 'disconnected' })
        await saveTarget(server)
        await database.db.getRepository(McpConsumerOAuthSession).delete(scope)
        await expect(service.status(input, true)).resolves.toEqual({ status: 'disconnected' })
    })
})

import { MCPServerType, XpertToolsetCategoryEnum } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { draftScope } from './auth/mcp-draft'
import { previewInput, commitInput, oauthDraft } from './mcp-setup.schema'
import { memberService } from './mcp-setup.service'
import { bindWorkspaceToolset } from '../xpert-template/capabilities/capability-toolsets'
import type { TXpertTeamDraft } from '@xpert-ai/contracts'

describe('MCP setup boundaries', () => {
    afterEach(() => jest.restoreAllMocks())
    const server = { type: 'http', url: 'https://example.test/mcp', auth: { type: 'oauth', binding: 'user' } }
    it('accepts OAuth preferences without accepting a token, owner or executable', () => {
        expect(previewInput.safeParse({ name: 'Docs', server }).success).toBe(true)
        for (const change of [
            { command: 'run' },
            { auth: { ...server.auth, refresh_token: 'private' } },
            { type: 'stdio' },
            { auth: { type: 'connector', bindingId: 'x' } }
        ]) {
            expect(previewInput.safeParse({ name: 'Docs', server: { ...server, ...change } }).success).toBe(false)
        }
        expect(oauthDraft.safeParse({ url: server.url, binding: 'user', userId: 'other' }).success).toBe(false)
        expect(commitInput.safeParse({ name: 'Docs', server, enabled: [] }).success).toBe(false)
    })
    it('scopes draft access to tenant, organization, workspace, actor and an active provisional session', () => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        const who = jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('owner')
        const scope = draftScope('w', 'id')
        expect(scope).toMatchObject({
            workspaceId: 'w',
            tenantId: 'tenant',
            organizationId: 'org',
            userId: 'owner',
            toolsetId: 'id'
        })
        expect(scope.stateHash.value).toEqual('setup:%')
        expect(scope.expiresAt.type).toEqual('moreThan')
        who.mockReturnValue('member')
        expect(draftScope('w', 'id').userId).not.toBe(scope.userId)
        who.mockReturnValue('')
        expect(() => draftScope('w', 'id')).toThrow()
    })
    it('does not disclose server configuration or disabled tools to members', () => {
        const safe = memberService({
            id: 'one',
            name: 'Docs',
            type: MCPServerType.HTTP,
            category: XpertToolsetCategoryEnum.MCP,
            schema: JSON.stringify({
                mcpServers: { '': { ...server, headers: { Authorization: 'private' }, env: { secret: 'private' } } }
            }),
            tools: [{ name: 'read', disabled: false }, { name: 'private', disabled: true }, { name: 'unspecified' }],
            options: { disableToolDefault: true }
        })
        expect(safe.tools?.map((t) => t.name)).toEqual(['read'])
        expect(JSON.stringify(safe)).not.toMatch(/private|example\.test|Authorization|secret/)
        expect(JSON.parse(safe.schema).mcpServers[''].auth).toEqual(server.auth)
    })
    it('only exposes personally authorizable services in account settings', () => {
        const item = {
            name: 'Docs',
            schema: JSON.stringify({
                servers: {
                    personal: server,
                    org: { ...server, auth: { type: 'oauth', binding: 'organization' } },
                    shared: { type: 'http', url: server.url }
                }
            })
        }
        const visible = memberService(item, true)
        expect(Object.keys(JSON.parse(visible.schema).mcpServers)).toEqual(['personal'])
        expect(
            memberService({ ...item, schema: JSON.stringify({ servers: { shared: { type: 'http' } } }) }, true).schema
        ).toBeUndefined()
    })

    it('preserves unrelated draft nodes and binds only once', () => {
        const draft: TXpertTeamDraft = {
            team: { agent: { key: 'main' } },
            nodes: [{ type: 'agent', key: 'main', entity: { key: 'main' }, position: { x: 0, y: 0 } }],
            connections: []
        }
        const toolset = { id: 'toolset', category: XpertToolsetCategoryEnum.MCP, name: 'Docs', type: 'http' }
        bindWorkspaceToolset(draft, toolset)
        bindWorkspaceToolset(draft, toolset)
        expect(draft.nodes.map((n) => n.key)).toEqual(['main', 'toolset'])
        expect(draft.connections).toEqual([
            { key: 'main/toolset', from: 'main', to: 'toolset', type: 'toolset', required: true }
        ])
        expect(() => bindWorkspaceToolset(draft, { ...toolset, id: 'main' })).toThrow()
    })
})

import { RequestContext } from '@xpert-ai/plugin-sdk'
import { WorkspaceConnectorsManagementService } from './workspace-connectors-management.service'

jest.mock('@xpert-ai/plugin-sdk', () => ({
    ...jest.requireActual('@xpert-ai/plugin-sdk'),
    RequestContext: {
        hasPermission: jest.fn(() => true),
        currentUser: jest.fn(() => ({ id: 'user-1' })),
        currentTenantId: jest.fn(() => 'tenant-1'),
        getOrganizationId: jest.fn(() => 'org-1'),
        getScope: jest.fn(() => ({ tenantId: 'tenant-1' }))
    }
}))

const projectId = '11111111-1111-4111-8111-111111111111'
const workspaceId = '22222222-2222-4222-8222-222222222222'
const connectorId = '33333333-3333-4333-8333-333333333333'

describe('WorkspaceConnectorsManagementService', () => {
    const connectors = { listBindings: jest.fn(), definitionsForScope: jest.fn() }
    const resolver = { resolve: jest.fn() }
    const queryBus = { execute: jest.fn() }
    const service = new WorkspaceConnectorsManagementService(
        connectors as never,
        resolver as never,
        queryBus as never,
        {} as never,
        []
    )

    beforeEach(() => {
        jest.clearAllMocks()
        jest.mocked(RequestContext.hasPermission).mockReturnValue(true)
        resolver.resolve.mockResolvedValue({
            status: 'ok',
            target: { projectId, workspaceId, projectName: 'Project', workspaceName: 'Workspace', canManage: true }
        })
        connectors.listBindings.mockResolvedValue([
            {
                id: connectorId,
                provider: 'github',
                scopeType: 'workspace',
                authorizationMode: 'shared',
                status: 'active',
                profile: { name: 'Team', email: 'team@example.test', token: 'secret' },
                scopes: ['repo'],
                createdAt: '2026-01-01T00:00:00.000Z'
            }
        ])
        connectors.definitionsForScope.mockResolvedValue([
            { provider: 'github', label: { en_US: 'GitHub' }, description: { en_US: 'GitHub connector' } },
            { provider: 'slack', label: { en_US: 'Slack' }, unavailable: 'not configured' }
        ])
    })

    it('lists installed and available connectors with bounded health', async () => {
        const result = await service.catalog(projectId, { page: 1, pageSize: 10 })
        expect(result).toMatchObject({ status: 'ok', total: 2, projectId, workspaceId })
        expect(result.items).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    provider: 'github',
                    installed: true,
                    status: 'active',
                    health: { status: 'healthy', healthy: true, hasError: false }
                }),
                expect.objectContaining({
                    provider: 'slack',
                    installed: false,
                    id: null,
                    status: 'unavailable',
                    health: expect.objectContaining({ status: 'unavailable' })
                })
            ])
        )
        expect(JSON.stringify(result)).not.toContain('secret')
    })

    it('inspects one connector and reports persisted health without credentials', async () => {
        const result = await service.inspect(projectId, { connectorRef: { id: connectorId } })
        expect(result).toMatchObject({
            status: 'ok',
            connector: expect.objectContaining({ id: connectorId }),
            health: expect.objectContaining({ healthy: true })
        })
        expect(JSON.stringify(result)).not.toContain('token')
        await expect(
            service.inspect(projectId, {
                connectorRef: { id: connectorId },
                expectedRevision: `${String(result.revision)}-stale`
            })
        ).resolves.toMatchObject({ status: 'conflict', code: 'revision_conflict' })
        await expect(service.health(projectId, { connectorRef: { provider: 'missing' } })).resolves.toMatchObject({
            status: 'not_found'
        })
    })

    it('fails closed on permission and target errors', async () => {
        jest.mocked(RequestContext.hasPermission).mockImplementation(() => {
            throw new Error('Unauthorized')
        })
        await expect(service.catalog(projectId, {})).rejects.toThrow('Unauthorized')
        resolver.resolve.mockResolvedValue({
            status: 'rejected',
            code: 'workspace_target_forbidden',
            summary: 'Forbidden'
        })
        await expect(service.catalog(projectId, {})).resolves.toMatchObject({ status: 'rejected' })
    })

    it('returns bounded plugin resource installation state and version', async () => {
        const plugin = {
            name: 'demo-plugin',
            packageName: 'demo-plugin',
            organizationId: 'org',
            instance: { meta: { name: 'demo-plugin', version: '1.2.3' } }
        }
        const pluginService = new WorkspaceConnectorsManagementService(
            connectors as never,
            resolver as never,
            queryBus as never,
            {} as never,
            [plugin] as never
        )
        await expect(pluginService.pluginResourcesCatalog(projectId, {})).resolves.toMatchObject({
            status: 'ok',
            total: 0
        })
    })
})

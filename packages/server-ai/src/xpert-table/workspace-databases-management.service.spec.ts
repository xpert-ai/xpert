import { RequestContext } from '@xpert-ai/plugin-sdk'
import { WorkspaceDatabasesManagementService } from './workspace-databases-management.service'

jest.mock('@xpert-ai/plugin-sdk', () => ({
    ...jest.requireActual('@xpert-ai/plugin-sdk'),
    RequestContext: {
        currentUser: jest.fn(() => ({ id: 'user-1', tenantId: 'tenant-1' })),
        hasPermission: jest.fn(() => true)
    }
}))

const projectId = '11111111-1111-4111-8111-111111111111'
const databaseId = '22222222-2222-4222-8222-222222222222'

function database() {
    return {
        id: databaseId,
        name: 'Analytics DB',
        type: { type: 'postgres', protocol: 'sql' },
        options: { host: 'private.internal', password: 'should-not-leak' }
    }
}

describe('WorkspaceDatabasesManagementService', () => {
    const dataSources = {
        findSqlDataSources: jest.fn(),
        getCatalogs: jest.fn(),
        getSchema: jest.fn(),
        ping: jest.fn()
    }
    const targetResolver = { resolve: jest.fn() }
    const service = new WorkspaceDatabasesManagementService(dataSources as never, targetResolver as never)

    beforeEach(() => {
        jest.clearAllMocks()
        jest.mocked(RequestContext.currentUser).mockReturnValue({ id: 'user-1', tenantId: 'tenant-1' } as never)
        jest.mocked(RequestContext.hasPermission).mockReturnValue(true)
        targetResolver.resolve.mockResolvedValue({
            status: 'ok',
            target: {
                projectId,
                workspaceId: 'workspace-1',
                projectName: 'Project',
                workspaceName: 'Workspace',
                canManage: true
            }
        })
        dataSources.findSqlDataSources.mockResolvedValue({ items: [database()], total: 1 })
    })

    it('lists bounded SQL database summaries through the target and scoped data-source service', async () => {
        const result = await service.catalog(projectId, { page: 1, pageSize: 10 })
        expect(result).toMatchObject({ status: 'ok', projectId, workspaceId: 'workspace-1', total: 1 })
        expect(result.items).toEqual([
            expect.objectContaining({ id: databaseId, name: 'Analytics DB', type: 'postgres', protocol: 'sql' })
        ])
        expect(JSON.stringify(result)).not.toContain('should-not-leak')
        expect(targetResolver.resolve).toHaveBeenCalledWith(projectId)
        expect(dataSources.findSqlDataSources).toHaveBeenCalledTimes(1)
    })

    it('returns safe schema metadata and a revision without credentials', async () => {
        dataSources.getCatalogs.mockResolvedValue([
            {
                name: 'public',
                tables: [{ name: 'orders', columns: [{ name: 'id', type: 'number', dataType: 'integer' }] }]
            }
        ])
        const result = await service.schemas(projectId, { databaseRef: { id: databaseId } })
        expect(result).toMatchObject({ status: 'ok', database: expect.objectContaining({ id: databaseId }), total: 1 })
        expect(result.schemas).toEqual([
            expect.objectContaining({
                name: 'public',
                tableCount: 1,
                tables: [expect.objectContaining({ name: 'orders', columnCount: 1 })]
            })
        ])
        expect(JSON.stringify(result)).not.toContain('should-not-leak')
    })

    it('lists bounded table metadata and returns structured unavailable on adapter failure', async () => {
        dataSources.getSchema.mockResolvedValue([
            {
                name: 'public',
                tables: [
                    { name: 'orders', label: 'Orders', columns: [{ name: 'id', type: 'number', dataType: 'integer' }] },
                    { name: 'users', label: 'Users', columns: [] }
                ]
            }
        ])
        const result = await service.tables(projectId, {
            databaseRef: { name: 'Analytics DB' },
            schema: 'public',
            search: 'order'
        })
        expect(result).toMatchObject({
            status: 'ok',
            total: 1,
            items: [expect.objectContaining({ name: 'orders', schema: 'public' })]
        })

        dataSources.getSchema.mockRejectedValue(new Error('password=secret'))
        const unavailable = await service.tables(projectId, { databaseRef: { id: databaseId } })
        expect(unavailable).toMatchObject({ status: 'unavailable', code: 'database_tables_unavailable', databaseId })
        expect(JSON.stringify(unavailable)).not.toContain('password=secret')
    })

    it('reports health status without exposing connection details', async () => {
        dataSources.ping.mockResolvedValue(undefined)
        await expect(service.health(projectId, { databaseRef: { id: databaseId } })).resolves.toMatchObject({
            status: 'ok',
            health: expect.objectContaining({ status: 'healthy' })
        })
        dataSources.ping.mockRejectedValue(new Error('host=private.internal password=secret'))
        const result = await service.health(projectId, { databaseRef: { id: databaseId } })
        expect(result).toMatchObject({ status: 'unavailable', code: 'database_health_unavailable' })
        expect(JSON.stringify(result)).not.toContain('password=secret')
    })

    it('fails closed when no managed Project workspace is resolved', async () => {
        targetResolver.resolve.mockResolvedValue({
            status: 'rejected',
            code: 'project_required',
            summary: 'Select a Project.'
        })
        await expect(service.catalog(undefined, {})).resolves.toMatchObject({
            status: 'rejected',
            code: 'project_required'
        })
        expect(dataSources.findSqlDataSources).not.toHaveBeenCalled()
    })

    it('requires the existing data-source view permission', async () => {
        jest.mocked(RequestContext.hasPermission).mockImplementation(() => {
            throw new Error('Unauthorized')
        })
        await expect(service.catalog(projectId, {})).rejects.toThrow('Unauthorized')
        expect(dataSources.findSqlDataSources).not.toHaveBeenCalled()
    })
})

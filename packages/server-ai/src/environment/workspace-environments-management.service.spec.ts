import { RequestContext } from '@xpert-ai/plugin-sdk'
import { WorkspaceEnvironmentsManagementService } from './workspace-environments-management.service'

jest.mock('@xpert-ai/plugin-sdk', () => ({
    ...jest.requireActual('@xpert-ai/plugin-sdk'),
    RequestContext: {
        currentUser: jest.fn(() => ({ id: 'user-1', tenantId: 'tenant-1' })),
        hasPermission: jest.fn(() => true)
    }
}))

const projectId = '11111111-1111-4111-8111-111111111111'
const workspaceId = '22222222-2222-4222-8222-222222222222'
const environmentId = '33333333-3333-4333-8333-333333333333'

function environment(overrides: Record<string, unknown> = {}) {
    return {
        id: environmentId,
        workspaceId,
        name: 'Production',
        isDefault: true,
        isArchived: false,
        variables: [
            { name: 'API_URL', value: 'https://example.test', type: 'default' },
            { name: 'API_KEY', value: 'secret-value', type: 'secret', owner: 'user-1' }
        ],
        ...overrides
    }
}

describe('WorkspaceEnvironmentsManagementService', () => {
    const environments = {
        getAllByWorkspace: jest.fn(),
        getDefaultByWorkspace: jest.fn(),
        setAsDefault: jest.fn(),
        update: jest.fn()
    }
    const targetResolver = { resolve: jest.fn() }
    const service = new WorkspaceEnvironmentsManagementService(environments as never, targetResolver as never)

    beforeEach(() => {
        jest.clearAllMocks()
        jest.mocked(RequestContext.currentUser).mockReturnValue({ id: 'user-1', tenantId: 'tenant-1' } as never)
        jest.mocked(RequestContext.hasPermission).mockReturnValue(true)
        targetResolver.resolve.mockResolvedValue({
            status: 'ok',
            target: { projectId, workspaceId, projectName: 'Project', workspaceName: 'Workspace', canManage: true }
        })
        environments.getAllByWorkspace.mockResolvedValue({ items: [environment()], total: 1 })
        environments.getDefaultByWorkspace.mockResolvedValue(environment())
    })

    it('lists safe active environment summaries without values', async () => {
        const result = await service.catalog(projectId, { page: 1, pageSize: 10 })
        expect(result).toMatchObject({ status: 'ok', projectId, workspaceId, total: 1 })
        expect(result.items).toEqual([
            expect.objectContaining({
                id: environmentId,
                name: 'Production',
                isDefault: true,
                variableCount: 2,
                secretVariableCount: 1,
                maskedVariableCount: 1
            })
        ])
        expect(JSON.stringify(result)).not.toContain('secret-value')
        expect(environments.getAllByWorkspace).toHaveBeenCalledWith(
            workspaceId,
            expect.anything(),
            false,
            expect.objectContaining({ id: 'user-1' })
        )
    })

    it('filters archived environments from the catalog', async () => {
        environments.getAllByWorkspace.mockResolvedValue({
            items: [
                environment(),
                environment({ id: '44444444-4444-4444-8444-444444444444', name: 'Archived', isArchived: true })
            ],
            total: 1
        })
        const result = await service.catalog(projectId, {})
        expect(result.total).toBe(1)
        expect(result.items).toEqual([expect.objectContaining({ name: 'Production' })])
    })

    it('returns masked variable status for an inspected environment', async () => {
        const result = await service.inspect(projectId, { environmentRef: { id: environmentId } })
        expect(result).toMatchObject({
            status: 'ok',
            environment: expect.objectContaining({ id: environmentId, variables: expect.any(Array) })
        })
        const inspected = result.environment as { variables: Array<Record<string, unknown>> }
        expect(inspected.variables).toEqual([
            expect.objectContaining({ name: 'API_URL', type: 'default', isMasked: false, hasValue: true }),
            expect.objectContaining({ name: 'API_KEY', type: 'secret', isMasked: true, hasValue: true })
        ])
        expect(JSON.stringify(result)).not.toContain('secret-value')
        expect(inspected.variables[0]).not.toHaveProperty('value')
        expect(inspected.variables[0]).not.toHaveProperty('valueLength')
    })

    it('returns the workspace default environment with safe variable metadata', async () => {
        const result = await service.default(projectId, {})
        expect(result).toMatchObject({
            status: 'ok',
            hasDefault: true,
            environment: expect.objectContaining({ name: 'Production' })
        })
        expect(JSON.stringify(result)).not.toContain('https://example.test')
        expect(environments.getDefaultByWorkspace).toHaveBeenCalledWith(workspaceId)
    })

    it('returns an explicit empty default state when no default is configured', async () => {
        environments.getDefaultByWorkspace.mockResolvedValue(null)
        await expect(service.default(projectId, {})).resolves.toMatchObject({
            status: 'ok',
            hasDefault: false,
            environment: null
        })
    })

    it('rejects stale revisions and missing workspace targets before reading environments', async () => {
        const current = await service.inspect(projectId, { environmentRef: { id: environmentId } })
        const revision = String(current.revision)
        await expect(
            service.inspect(projectId, { environmentRef: { id: environmentId }, expectedRevision: `${revision}-stale` })
        ).resolves.toMatchObject({ status: 'conflict' })

        jest.clearAllMocks()
        targetResolver.resolve.mockResolvedValue({
            status: 'rejected',
            code: 'project_required',
            summary: 'Select a Project.'
        })
        await expect(service.catalog(undefined, {})).resolves.toMatchObject({
            status: 'rejected',
            code: 'project_required'
        })
        expect(environments.getAllByWorkspace).not.toHaveBeenCalled()
    })

    it('requires the existing Xpert edit permission', async () => {
        jest.mocked(RequestContext.hasPermission).mockImplementation(() => {
            throw new Error('Unauthorized')
        })
        await expect(service.catalog(projectId, {})).rejects.toThrow('Unauthorized')
        expect(environments.getAllByWorkspace).not.toHaveBeenCalled()
    })

    it('sets an inspected active environment as default with confirmation and revision', async () => {
        const candidate = environment({ isDefault: false })
        environments.getAllByWorkspace.mockReset()
        environments.getAllByWorkspace.mockResolvedValueOnce({ items: [candidate], total: 1 })
        const inspected = await service.inspect(projectId, { environmentRef: { id: environmentId } })
        environments.getAllByWorkspace
            .mockResolvedValueOnce({ items: [candidate], total: 1 })
            .mockResolvedValueOnce({ items: [environment({ isDefault: true })], total: 1 })
        const result = await service.setDefault(projectId, {
            environmentRef: { id: environmentId },
            expectedRevision: String(inspected.revision),
            confirmed: true
        })
        expect(result).toMatchObject({
            status: 'ok',
            applied: true,
            environment: expect.objectContaining({ isDefault: true })
        })
        expect(environments.setAsDefault).toHaveBeenCalledWith(environmentId)
        expect(JSON.stringify(result)).not.toContain('secret-value')
    })

    it('updates only default variables and rejects secret variables', async () => {
        environments.getAllByWorkspace.mockReset()
        environments.getAllByWorkspace.mockResolvedValueOnce({ items: [environment()], total: 1 })
        const inspected = await service.inspect(projectId, { environmentRef: { id: environmentId } })
        environments.getAllByWorkspace
            .mockResolvedValueOnce({ items: [environment()], total: 1 })
            .mockResolvedValueOnce({
                items: [
                    environment({
                        variables: [
                            { name: 'API_URL', value: 'https://updated.test', type: 'default' },
                            { name: 'API_KEY', value: 'secret-value', type: 'secret', owner: 'user-1' }
                        ]
                    })
                ],
                total: 1
            })
        const result = await service.updateVariables(projectId, {
            environmentRef: { id: environmentId },
            variables: [{ name: 'API_URL', value: 'https://updated.test' }],
            expectedRevision: String(inspected.revision),
            confirmed: true
        })
        expect(result).toMatchObject({ status: 'ok', applied: true, changedVariableNames: ['API_URL'] })
        expect(environments.update).toHaveBeenCalledWith(environmentId, {
            variables: [
                { name: 'API_URL', value: 'https://updated.test', type: 'default' },
                { name: 'API_KEY', value: 'secret-value', type: 'secret', owner: 'user-1' }
            ]
        })
        expect(JSON.stringify(result)).not.toContain('https://updated.test')

        jest.clearAllMocks()
        targetResolver.resolve.mockResolvedValue({ status: 'ok', target: { projectId, workspaceId, canManage: true } })
        environments.getAllByWorkspace.mockResolvedValue({ items: [environment()], total: 1 })
        const current = await service.inspect(projectId, { environmentRef: { id: environmentId } })
        await expect(
            service.updateVariables(projectId, {
                environmentRef: { id: environmentId },
                variables: [{ name: 'API_KEY', value: 'attempted-secret-change' }],
                expectedRevision: String(current.revision),
                confirmed: true
            })
        ).resolves.toMatchObject({ status: 'rejected', code: 'secret_variable_forbidden' })
        expect(environments.update).not.toHaveBeenCalled()
    })

    it('returns unknown outcome when a write cannot be verified', async () => {
        environments.getAllByWorkspace.mockResolvedValue({ items: [environment({ isDefault: false })], total: 1 })
        const inspected = await service.inspect(projectId, { environmentRef: { id: environmentId } })
        environments.setAsDefault.mockRejectedValueOnce(new Error('connection dropped'))
        await expect(
            service.setDefault(projectId, {
                environmentRef: { id: environmentId },
                expectedRevision: String(inspected.revision),
                confirmed: true
            })
        ).resolves.toMatchObject({ status: 'unavailable', outcome: 'unknown', verificationRequired: true })
    })
})

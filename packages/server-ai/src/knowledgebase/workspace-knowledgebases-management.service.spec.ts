import { RequestContext } from '@xpert-ai/plugin-sdk'
import { WorkspaceKnowledgebasesManagementService } from './workspace-knowledgebases-management.service'

jest.mock('@xpert-ai/plugin-sdk', () => ({
    ...jest.requireActual('@xpert-ai/plugin-sdk'),
    RequestContext: {
        currentUser: jest.fn(() => ({ id: 'user-1', tenantId: 'tenant-1' })),
        hasPermission: jest.fn(() => true)
    }
}))

const projectId = '11111111-1111-4111-8111-111111111111'
const workspaceId = '22222222-2222-4222-8222-222222222222'
const knowledgebaseId = '33333333-3333-4333-8333-333333333333'
const documentId = '44444444-4444-4444-8444-444444444444'

function knowledgebase(overrides: Record<string, unknown> = {}) {
    return {
        id: knowledgebaseId,
        name: 'Product docs',
        description: 'Public documentation',
        type: 'standard',
        status: 'ready',
        permission: 'private',
        documentNum: 1,
        tokenNum: 100,
        chunkNum: 4,
        embeddingRevision: 2,
        graphRag: { enabled: true },
        graphStatus: 'ready',
        graphRevision: 3,
        ...overrides
    }
}

function document(overrides: Record<string, unknown> = {}) {
    return {
        id: documentId,
        knowledgebaseId,
        name: 'guide.md',
        sourceType: 'file',
        type: 'markdown',
        category: 'document',
        folder: '/',
        mimeType: 'text/markdown',
        size: '12',
        status: 'finish',
        progress: 100,
        processMsg: 'internal parser detail',
        tokenNum: 100,
        chunkNum: 4,
        disabled: false,
        version: 2,
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        createdAt: new Date('2025-12-01T00:00:00.000Z'),
        filePath: '/private/path/guide.md',
        fileUrl: 'https://private.invalid/guide.md',
        metadata: { secret: 'do-not-return' },
        ...overrides
    }
}

describe('WorkspaceKnowledgebasesManagementService', () => {
    const knowledgebases = { getAllByWorkspace: jest.fn() }
    const documents = { findAll: jest.fn(), startProcessing: jest.fn() }
    const targetResolver = { resolve: jest.fn() }
    const service = new WorkspaceKnowledgebasesManagementService(
        knowledgebases as never,
        documents as never,
        targetResolver as never
    )

    beforeEach(() => {
        jest.clearAllMocks()
        jest.mocked(RequestContext.currentUser).mockReturnValue({ id: 'user-1', tenantId: 'tenant-1' } as never)
        jest.mocked(RequestContext.hasPermission).mockReturnValue(true)
        targetResolver.resolve.mockResolvedValue({
            status: 'ok',
            target: { projectId, workspaceId, projectName: 'Project', workspaceName: 'Workspace', canManage: true }
        })
        knowledgebases.getAllByWorkspace.mockResolvedValue({ items: [knowledgebase()], total: 1 })
        documents.findAll.mockResolvedValue({ items: [document()], total: 1 })
    })

    it('lists ACL-filtered knowledgebases with bounded index summaries', async () => {
        const result = await service.catalog(projectId, { page: 1, pageSize: 10 })
        expect(result).toMatchObject({ status: 'ok', projectId, workspaceId, total: 1 })
        expect(result.items).toEqual([
            expect.objectContaining({
                id: knowledgebaseId,
                name: 'Product docs',
                embedding: expect.objectContaining({ status: 'ready', revision: 2 }),
                graph: expect.objectContaining({ enabled: true, status: 'ready', revision: 3 })
            })
        ])
        expect(knowledgebases.getAllByWorkspace).toHaveBeenCalledWith(
            workspaceId,
            expect.anything(),
            false,
            expect.objectContaining({ id: 'user-1' })
        )
    })

    it('returns document status without content, storage paths, metadata, or raw process messages', async () => {
        const result = await service.documentsStatus(projectId, {
            knowledgebaseRef: { id: knowledgebaseId },
            page: 1,
            pageSize: 10
        })
        expect(result).toMatchObject({ status: 'ok', total: 1 })
        expect(JSON.stringify(result)).not.toContain('private/path')
        expect(JSON.stringify(result)).not.toContain('private.invalid')
        expect(JSON.stringify(result)).not.toContain('do-not-return')
        expect(JSON.stringify(result)).not.toContain('internal parser detail')
        expect(documents.findAll).toHaveBeenCalledWith(expect.objectContaining({ where: { knowledgebaseId } }))
    })

    it('returns bounded index status and hides internal index details', async () => {
        const result = await service.indexStatus(projectId, { knowledgebaseRef: { id: knowledgebaseId } })
        expect(result).toMatchObject({ status: 'ok', index: expect.objectContaining({ knowledgebaseId }) })
        expect(JSON.stringify(result)).not.toContain('embeddingModelFingerprint')
        expect(JSON.stringify(result)).not.toContain('embeddingDimensions')
        expect(JSON.stringify(result)).not.toContain('graphIndexError')
    })

    it('accepts the catalog revision when inspecting index status', async () => {
        const catalog = await service.catalog(projectId, { page: 1, pageSize: 10 })
        const catalogRevision = (catalog.items as Array<Record<string, unknown>>)[0].revision as string
        const result = await service.indexStatus(projectId, {
            knowledgebaseRef: { id: knowledgebaseId },
            expectedRevision: catalogRevision
        })
        expect(result).toMatchObject({ status: 'ok', revision: catalogRevision })
        expect(result.indexRevision).toEqual(expect.any(String))
    })

    it('returns a revision conflict and stops stale document inspection', async () => {
        const current = await service.documentsStatus(projectId, { knowledgebaseRef: { id: knowledgebaseId } })
        await expect(
            service.documentsStatus(projectId, {
                knowledgebaseRef: { id: knowledgebaseId },
                expectedRevision: `${String(current.revision)}-stale`
            })
        ).resolves.toMatchObject({ status: 'conflict', code: 'revision_conflict' })
    })

    it('starts selected document processing only after an explicit revision-confirmed request', async () => {
        const current = await service.documentsStatus(projectId, { knowledgebaseRef: { id: knowledgebaseId } })
        documents.startProcessing.mockResolvedValue([document({ status: 'running', progress: 0 })])
        const result = await service.startProcessing(projectId, {
            knowledgebaseRef: { id: knowledgebaseId },
            documentIds: [documentId],
            expectedRevision: current.revision as string,
            confirmed: true
        })
        expect(result).toMatchObject({ status: 'ok', applied: true, outcome: 'applied' })
        expect(documents.startProcessing).toHaveBeenCalledWith([documentId], knowledgebaseId)
    })

    it('does not start processing with a stale document revision', async () => {
        const result = await service.startProcessing(projectId, {
            knowledgebaseRef: { id: knowledgebaseId },
            documentIds: [documentId],
            expectedRevision: 'stale',
            confirmed: true
        })
        expect(result).toMatchObject({ status: 'conflict', code: 'revision_conflict' })
        expect(documents.startProcessing).not.toHaveBeenCalled()
    })

    it('requires the existing knowledgebase edit permission and target resolution', async () => {
        jest.mocked(RequestContext.hasPermission).mockImplementation(() => {
            throw new Error('Unauthorized')
        })
        await expect(service.catalog(projectId, {})).rejects.toThrow('Unauthorized')
        expect(knowledgebases.getAllByWorkspace).not.toHaveBeenCalled()
    })
})

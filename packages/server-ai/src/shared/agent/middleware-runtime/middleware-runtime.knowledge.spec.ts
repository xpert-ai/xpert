import { useMiddlewareRuntimeFixture } from './middleware-runtime.test-fixture'
import {
    KnowledgebaseDocumentsRuntimeCapability,
    KnowledgebaseProvisioningRuntimeCapability,
    ProjectProvisioningRuntimeCapability,
    KnowledgebaseRuntimeCapability
} from '@xpert-ai/plugin-sdk'
import {
    CreateKnowledgebaseDocumentsCommand,
    DeleteAgentKnowledgeChunksCommand,
    DeleteKnowledgebaseDocumentsCommand,
    ImportKnowledgebaseArchiveCommand,
    ListKnowledgebaseDocumentsCommand,
    ReprocessKnowledgebaseDocumentsCommand,
    EnsureKnowledgebasesCommand,
    UploadKnowledgebaseDocumentFileCommand,
    WriteAgentKnowledgeChunkCommand
} from '../../../knowledgebase/commands'
import { ConnectAgentKnowledgebasesCommand } from '../../../xpert-agent/commands'
import { KnowledgeSearchQuery, ListWorkspaceKnowledgebasesQuery } from '../../../knowledgebase/queries'
import { EnsureXpertProjectCommand } from '../../../xpert-project/commands'

describe('AgentMiddlewareRuntimeService knowledge', () => {
    const fixture = useMiddlewareRuntimeFixture()

    it('exposes knowledgebase search through the runtime facade', async () => {
        const { queryBus, service } = fixture()
        queryBus.execute.mockImplementation(async (query: unknown) => {
            if (query instanceof KnowledgeSearchQuery) {
                return {
                    documents: [
                        {
                            pageContent: 'Product profile',
                            metadata: {
                                rootId: 'root-1',
                                score: 0.92
                            }
                        }
                    ],
                    diagnostics: []
                }
            }

            throw new Error(`Unexpected query: ${query?.constructor?.name}`)
        })

        const docs = await service.api.capabilities?.require(KnowledgebaseRuntimeCapability).search({
            knowledgebaseIds: ['kb-1'],
            query: 'YBX4 180M',
            k: 5,
            filter: {
                kind: 'condition',
                field: 'documentType',
                operator: 'eq',
                value: {
                    kind: 'literal',
                    value: 'bom-product-profile'
                }
            },
            retrieval: {
                mode: 'hybrid'
            },
            source: 'test',
            requestId: 'request-1'
        })

        expect(docs?.documents[0].metadata?.['rootId']).toBe('root-1')
        const query = queryBus.execute.mock.calls[0][0] as KnowledgeSearchQuery
        expect(query.input).toEqual(
            expect.objectContaining({
                tenantId: 'tenant-1',
                organizationId: 'org-1',
                knowledgebases: ['kb-1'],
                query: 'YBX4 180M',
                source: 'test',
                id: 'request-1'
            })
        )
    })

    it('lists workspace knowledgebases through the runtime facade', async () => {
        const { queryBus, service } = fixture()
        queryBus.execute.mockImplementation(async (query: unknown) => {
            if (query instanceof ListWorkspaceKnowledgebasesQuery) {
                return [
                    {
                        id: 'kb-1',
                        name: '业务知识库',
                        type: 'Standard',
                        status: 'ready',
                        permission: 'Private',
                        workspaceId: 'workspace-1',
                        documentNum: 3,
                        chunkNum: 12
                    }
                ]
            }

            throw new Error(`Unexpected query: ${query?.constructor?.name}`)
        })

        const items = await service.api.capabilities?.require(KnowledgebaseRuntimeCapability).list({
            workspaceId: 'workspace-1',
            limit: 20
        })

        expect(items).toEqual([
            expect.objectContaining({
                id: 'kb-1',
                name: '业务知识库',
                workspaceId: 'workspace-1',
                documentNum: 3,
                chunkNum: 12
            })
        ])
        const query = queryBus.execute.mock.calls[0][0] as ListWorkspaceKnowledgebasesQuery
        expect(query.input).toEqual({
            workspaceId: 'workspace-1',
            published: undefined,
            limit: 20
        })
    })

    it('exposes managed knowledgebase provisioning and Agent binding through the runtime facade', async () => {
        const { commandBus, service } = fixture()
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof EnsureKnowledgebasesCommand) {
                return {
                    namespace: command.input.namespace,
                    workspaceId: command.input.workspaceId,
                    knowledgebases: command.input.knowledgebases.map((item, index) => ({
                        id: `kb-${index + 1}`,
                        key: item.key,
                        name: item.name,
                        operation: 'created'
                    }))
                }
            }
            if (command instanceof ConnectAgentKnowledgebasesCommand) {
                return {
                    xpertId: command.input.xpertId,
                    agentKey: command.input.agentKey,
                    knowledgebaseIds: command.input.knowledgebaseIds,
                    addedKnowledgebaseIds: command.input.knowledgebaseIds
                }
            }
            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const capability = service.api.capabilities?.require(KnowledgebaseProvisioningRuntimeCapability)
        const ensured = await capability?.ensure({
            workspaceId: 'workspace-1',
            namespace: 'managed_knowledge_four_layer',
            inheritEmbeddingModel: true,
            knowledgebases: [
                {
                    key: 'source',
                    name: 'BOM Source',
                    description: 'Managed source documents',
                    permission: 'private',
                    graphRag: { enabled: true }
                }
            ]
        })
        const connected = await capability?.connectAgent({
            workspaceId: 'workspace-1',
            xpertId: 'xpert-1',
            agentKey: 'Agent_Main',
            knowledgebaseIds: ensured?.knowledgebases.map((item) => item.id) ?? []
        })

        expect(ensured?.knowledgebases).toEqual([
            expect.objectContaining({ id: 'kb-1', key: 'source', operation: 'created' })
        ])
        expect((commandBus.execute.mock.calls[0][0] as EnsureKnowledgebasesCommand).input.inheritEmbeddingModel).toBe(
            true
        )
        expect(
            (commandBus.execute.mock.calls[0][0] as EnsureKnowledgebasesCommand).input.knowledgebases[0].graphRag
        ).toEqual({
            enabled: true
        })
        expect(connected).toEqual(
            expect.objectContaining({
                xpertId: 'xpert-1',
                agentKey: 'Agent_Main',
                knowledgebaseIds: ['kb-1']
            })
        )
        expect(commandBus.execute.mock.calls[0][0]).toBeInstanceOf(EnsureKnowledgebasesCommand)
        expect(commandBus.execute.mock.calls[1][0]).toBeInstanceOf(ConnectAgentKnowledgebasesCommand)
    })

    it('exposes idempotent platform Project provisioning through the runtime facade', async () => {
        const { commandBus, service } = fixture()
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof EnsureXpertProjectCommand) {
                return {
                    projectId: command.input.projectId,
                    workspaceId: command.input.workspaceId,
                    xpertIds: [command.input.xpertId],
                    operation: 'created'
                }
            }
            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const result = await service.api.capabilities?.require(ProjectProvisioningRuntimeCapability).ensure({
            projectId: 'project-1',
            workspaceId: 'workspace-1',
            xpertId: 'xpert-1',
            name: 'Tender project',
            status: 'active'
        })

        expect(result).toEqual({
            projectId: 'project-1',
            workspaceId: 'workspace-1',
            xpertIds: ['xpert-1'],
            operation: 'created'
        })
        expect(commandBus.execute.mock.calls[0][0]).toBeInstanceOf(EnsureXpertProjectCommand)
    })

    it('exposes knowledgebase chunk write through the runtime facade', async () => {
        const { commandBus, service } = fixture()
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof WriteAgentKnowledgeChunkCommand) {
                return {
                    status: 'created',
                    chunkId: 'chunk-1'
                }
            }

            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const result = await service.api.capabilities?.require(KnowledgebaseRuntimeCapability).writeChunk({
            xpertId: 'xpert-1',
            agentKey: 'agent-1',
            knowledgebaseIds: ['kb-1'],
            knowledgebaseId: 'kb-1',
            text: 'BOM profile',
            title: 'BOM root',
            metadata: {
                rootId: 'root-1'
            },
            writeKey: 'bom-root:root-1'
        })

        expect(result?.status).toBe('created')
        const command = commandBus.execute.mock.calls[0][0] as WriteAgentKnowledgeChunkCommand
        expect(command.input).toEqual(
            expect.objectContaining({
                xpertId: 'xpert-1',
                agentKey: 'agent-1',
                knowledgebaseId: 'kb-1',
                writeKey: 'bom-root:root-1'
            })
        )
    })

    it('exposes knowledgebase chunk deletion through the runtime facade', async () => {
        const { commandBus, service } = fixture()
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof DeleteAgentKnowledgeChunksCommand) {
                return {
                    deletedCount: 2,
                    knowledgebaseId: 'kb-1'
                }
            }

            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const result = await service.api.capabilities?.require(KnowledgebaseRuntimeCapability).deleteChunks({
            xpertId: 'xpert-1',
            agentKey: 'agent-1',
            knowledgebaseIds: ['kb-1'],
            knowledgebaseId: 'kb-1',
            writeKeyPrefix: 'bom-product-profile:v2:root-1:'
        })

        expect(result?.deletedCount).toBe(2)
        const command = commandBus.execute.mock.calls[0][0] as DeleteAgentKnowledgeChunksCommand
        expect(command.input).toEqual(
            expect.objectContaining({
                xpertId: 'xpert-1',
                agentKey: 'agent-1',
                knowledgebaseId: 'kb-1',
                writeKeyPrefix: 'bom-product-profile:v2:root-1:'
            })
        )
    })

    it('exposes the knowledgebase document catalog through the runtime facade', async () => {
        const { commandBus, service } = fixture()
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof ListKnowledgebaseDocumentsCommand) {
                return { documents: [{ id: 'doc-1', name: 'agreement.pdf' }], total: 1, page: 1, pageSize: 20 }
            }
            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const result = await service.api.capabilities?.require(KnowledgebaseDocumentsRuntimeCapability).listDocuments({
            knowledgebaseId: 'kb-1',
            page: 1,
            pageSize: 20,
            search: 'agreement'
        })

        expect(result?.documents[0]?.id).toBe('doc-1')
        const command = commandBus.execute.mock.calls[0][0] as ListKnowledgebaseDocumentsCommand
        expect(command.input).toEqual({ knowledgebaseId: 'kb-1', page: 1, pageSize: 20, search: 'agreement' })
    })

    it('exposes knowledgebase document upload through the runtime facade', async () => {
        const { commandBus, service } = fixture()
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof UploadKnowledgebaseDocumentFileCommand) {
                return {
                    name: 'reference.pdf',
                    filePath: 'files/reference.pdf',
                    fileUrl: 'https://files.example/reference.pdf',
                    sourceHash: 'hash-1'
                }
            }

            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const result = await service.api.capabilities?.require(KnowledgebaseDocumentsRuntimeCapability).uploadFile({
            knowledgebaseId: 'kb-1',
            file: {
                buffer: Buffer.from('pdf'),
                originalname: 'reference.pdf',
                mimetype: 'application/pdf'
            },
            path: 'contract-reference-packages/25C13087'
        })

        expect(result?.sourceHash).toBe('hash-1')
        const command = commandBus.execute.mock.calls[0][0] as UploadKnowledgebaseDocumentFileCommand
        expect(command.input).toEqual(
            expect.objectContaining({
                knowledgebaseId: 'kb-1',
                path: 'contract-reference-packages/25C13087',
                file: expect.objectContaining({
                    originalname: 'reference.pdf'
                })
            })
        )
    })

    it('exposes knowledgebase archive import through the runtime facade', async () => {
        const { commandBus, service } = fixture()
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof ImportKnowledgebaseArchiveCommand) {
                return {
                    archive: {
                        name: 'reference.zip',
                        filePath: 'files/reference.zip',
                        fileUrl: 'https://files.example/reference.zip'
                    },
                    documents: [{ id: 'doc-1', name: 'spec.pdf', knowledgebaseId: 'kb-1' }],
                    skipped: [],
                    warnings: [],
                    processingStarted: true
                }
            }

            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const result = await service.api.capabilities?.require(KnowledgebaseDocumentsRuntimeCapability).importArchive({
            knowledgebaseId: 'kb-1',
            file: {
                buffer: Buffer.from('zip'),
                originalname: 'reference.zip',
                mimetype: 'application/zip'
            },
            packageCode: '25C13087',
            process: true
        })

        expect(result?.documents[0]?.id).toBe('doc-1')
        const command = commandBus.execute.mock.calls[0][0] as ImportKnowledgebaseArchiveCommand
        expect(command.input).toEqual(
            expect.objectContaining({
                knowledgebaseId: 'kb-1',
                packageCode: '25C13087',
                process: true
            })
        )
    })

    it('exposes knowledgebase document creation through the runtime facade', async () => {
        const { commandBus, service } = fixture()
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof CreateKnowledgebaseDocumentsCommand) {
                return {
                    documents: [{ id: 'doc-1', name: 'reference.pdf', knowledgebaseId: 'kb-1' }],
                    processingStarted: true
                }
            }

            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const result = await service.api.capabilities
            ?.require(KnowledgebaseDocumentsRuntimeCapability)
            .createDocuments({
                knowledgebaseId: 'kb-1',
                documents: [
                    {
                        name: 'reference.pdf',
                        filePath: 'files/reference.pdf',
                        metadata: {
                            documentType: 'contract-reference-source'
                        }
                    }
                ],
                process: true
            })

        expect(result?.processingStarted).toBe(true)
        const command = commandBus.execute.mock.calls[0][0] as CreateKnowledgebaseDocumentsCommand
        expect(command.input).toEqual(
            expect.objectContaining({
                knowledgebaseId: 'kb-1',
                process: true
            })
        )
    })

    it('reprocesses scoped knowledge documents with a replacement parser contract', async () => {
        const { commandBus, service } = fixture()
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof ReprocessKnowledgebaseDocumentsCommand) {
                return { documents: [{ id: 'doc-1', status: 'running', knowledgebaseId: 'kb-1' }] }
            }
            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const result = await service.api.capabilities
            ?.require(KnowledgebaseDocumentsRuntimeCapability)
            .reprocessDocuments({
                knowledgebaseId: 'kb-1',
                documentIds: ['doc-1'],
                parserConfig: { imageUnderstandingType: 'image-policy-v2' }
            })

        expect(result?.documents[0]?.status).toBe('running')
        const command = commandBus.execute.mock.calls[0][0] as ReprocessKnowledgebaseDocumentsCommand
        expect(command.input).toEqual({
            knowledgebaseId: 'kb-1',
            documentIds: ['doc-1'],
            parserConfig: { imageUnderstandingType: 'image-policy-v2' }
        })
    })

    it('exposes knowledgebase document deletion through the runtime facade', async () => {
        const { commandBus, service } = fixture()
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof DeleteKnowledgebaseDocumentsCommand) {
                return {
                    knowledgebaseId: 'kb-1',
                    documentIds: ['doc-1'],
                    deletedDocumentCount: 1,
                    missingDocumentIds: []
                }
            }

            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const result = await service.api.capabilities
            ?.require(KnowledgebaseDocumentsRuntimeCapability)
            .deleteDocuments({
                knowledgebaseId: 'kb-1',
                documentIds: ['doc-1']
            })

        expect(result?.deletedDocumentCount).toBe(1)
        const command = commandBus.execute.mock.calls[0][0] as DeleteKnowledgebaseDocumentsCommand
        expect(command.input).toEqual({
            knowledgebaseId: 'kb-1',
            documentIds: ['doc-1']
        })
    })
})

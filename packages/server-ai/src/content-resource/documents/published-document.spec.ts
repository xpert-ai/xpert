import { SYSTEM_GLOBAL_SCOPE, type StrategySource } from '@xpert-ai/plugin-sdk'
import { ForbiddenException } from '@nestjs/common'
import { projectDocumentRead } from '../../xpert-project/services/project-view-read-access'
import { ContentDocument, ContentRevision } from './entities'
import { documentHash } from './document-store.service'
import { publishedDocument } from './published-document'

jest.mock('../../xpert-project/services/project-view-read-access', () => ({ projectDocumentRead: jest.fn() }))

describe('committed plugin document reads', () => {
    const actor = { tenantId: 'tenant', organizationId: 'org', userId: 'visitor' }
    const input = { actor, projectId: 'project', resourceId: 'page' }
    const grant = {
        ...actor,
        systemPlugin: '@example/reports',
        sourceProvider: 'reports',
        modelKey: 'reports.text'
    }
    const provider = { title: 'Reports', authorize: jest.fn() }
    const trusted = { kind: 'plugin', scopeKey: SYSTEM_GLOBAL_SCOPE, pluginName: grant.systemPlugin } as const
    const providers = {
        findByName: jest.fn((): typeof provider | undefined => provider),
        getSource: jest.fn((): StrategySource => trusted)
    }
    const content = Buffer.from('Published text. token=example')
    const hash = documentHash(content)
    const row = Object.assign(new ContentDocument(), {
        id: 'page',
        path: 'test.md',
        headRevisionId: 'current',
        fileHash: hash,
        projectionPending: true
    })
    const revision = Object.assign(new ContentRevision(), { id: 'current', hash })
    function fixture() {
        const documents = { findOneBy: jest.fn(async () => row), existsBy: jest.fn(async () => true) }
        const revisions = { findOneBy: jest.fn(async (): Promise<ContentRevision | null> => revision) }
        const bytes = jest.fn(async () => content)
        const store = { documents, revisions, bytes }
        return { store, documents, revisions, bytes }
    }
    beforeEach(() => {
        jest.clearAllMocks()
        jest.mocked(projectDocumentRead).mockReturnValue(grant)
    })
    it('keeps normal reads on the member path', async () => {
        jest.mocked(projectDocumentRead).mockReturnValue(null)
        const { store, documents } = fixture()
        await expect(publishedDocument(store, providers, input)).resolves.toBeNull()
        expect(providers.findByName).not.toHaveBeenCalled()
        expect(documents.findOneBy).not.toHaveBeenCalled()
    })
    it('rejects missing, built-in, shadowed and foreign content providers before reading a document', async () => {
        const { store, documents } = fixture()
        providers.findByName.mockReturnValueOnce(undefined)
        await expect(publishedDocument(store, providers, input)).rejects.toThrow(ForbiddenException)
        for (const source of [
            { kind: 'builtin', scopeKey: SYSTEM_GLOBAL_SCOPE },
            { ...trusted, scopeKey: 'org' },
            { ...trusted, pluginName: '@example/another' }
        ] satisfies StrategySource[]) {
            providers.getSource.mockReturnValueOnce(source)
            await expect(publishedDocument(store, providers, input)).rejects.toThrow(ForbiddenException)
        }
        expect(providers.findByName).toHaveBeenCalledWith(grant.sourceProvider, actor.organizationId)
        expect(documents.findOneBy).not.toHaveBeenCalled()
    })
    it('reads the committed head during indexing and redacts text without any room access', async () => {
        const { store, documents, revisions } = fixture()
        await expect(publishedDocument(store, providers, input)).resolves.toMatchObject({
            markdown: 'Published text. token=[REDACTED]'
        })
        expect(projectDocumentRead).toHaveBeenCalledWith('project', 'page')
        const scope = { tenantId: 'tenant', organizationId: 'org' }
        expect(documents.findOneBy).toHaveBeenCalledWith({
            ...scope,
            projectId: 'project',
            id: 'page',
            sourceProvider: grant.sourceProvider,
            sourceId: 'page',
            status: 'ready',
            modelKey: grant.modelKey
        })
        expect(revisions.findOneBy).toHaveBeenCalledWith({
            ...scope,
            id: 'current',
            status: 'committed',
            hash,
            resourceId: 'page'
        })
    })
    it('rejects mismatched actors, Assistant contexts and missing read grants before lookup', async () => {
        const { store, documents } = fixture()
        for (const key of ['tenantId', 'organizationId', 'userId']) {
            await expect(
                publishedDocument(store, providers, { ...input, actor: { ...actor, [key]: 'other' } })
            ).rejects.toThrow(ForbiddenException)
        }
        await expect(publishedDocument(store, providers, { ...input, assistantId: 'agent' })).rejects.toThrow(
            ForbiddenException
        )
        jest.mocked(projectDocumentRead).mockImplementation(() => {
            throw new ForbiddenException()
        })
        await expect(publishedDocument(store, providers, input)).rejects.toThrow(ForbiddenException)
        expect(documents.findOneBy).not.toHaveBeenCalled()
    })
    it('fails closed for unavailable or stale revisions and mismatched bytes', async () => {
        const { store, bytes, documents, revisions } = fixture()
        revisions.findOneBy.mockResolvedValueOnce(null)
        await expect(publishedDocument(store, providers, input)).rejects.toThrow(ForbiddenException)
        expect(bytes).not.toHaveBeenCalled()
        bytes.mockResolvedValueOnce(Buffer.from('other'))
        await expect(publishedDocument(store, providers, input)).rejects.toThrow(ForbiddenException)
        documents.existsBy.mockResolvedValueOnce(false)
        await expect(publishedDocument(store, providers, input)).rejects.toThrow(ForbiddenException)
    })
})

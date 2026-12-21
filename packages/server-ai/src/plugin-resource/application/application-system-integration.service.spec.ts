import { ApplicationKnowledgebasesService } from './application-knowledgebases.service'
import { KnowledgebaseApplicationService } from '../../knowledgebase/management/knowledgebase-application.service'
import {
    applicationParserChanges,
    applicationLibraryRefs,
    assertApplicationParsers
} from './application-knowledge-parsers'
import { BadRequestException } from '@nestjs/common'
import { IntegrationFeatureEnum, RequestScopeLevel } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ApplicationSystemIntegrationService } from './application-system-integration.service'
import { selectSystemIntegrations, withSystemIntegrations } from './application-system-integration-bindings'

const selection = { transformerType: 'parser', transformerIntegration: '11111111-1111-4111-8111-111111111111' }
const integration = {
    kind: 'integration' as const,
    key: 'data',
    label: 'Data',
    provider: ['other', 'provider'],
    features: [IntegrationFeatureEnum.KNOWLEDGE]
}
const reader = { kind: 'document-transformer' as const, key: 'reader', label: 'Reader', providesImageText: true }
const connection = { kind: integration.kind, integrationId: selection.transformerIntegration }
const parser = { kind: reader.kind, ...selection }
const refs = {
    'system-integration:data': connection.integrationId,
    'system-integration:reader:transformer': 'parser',
    'system-integration:reader:integration': selection.transformerIntegration
}
const installation = { resourceRefs: refs }
const processor = {
    meta: { name: 'parser', supportedFileTypes: ['pdf'], providesImageText: true },
    permissions: [{ type: 'integration', service: 'provider' }]
}
const option = { ...parser, name: 'Reader', provider: 'provider' }
function fixture() {
    jest.spyOn(RequestContext, 'getScope').mockReturnValue({
        level: RequestScopeLevel.ORGANIZATION,
        tenantId: 'tenant',
        organizationId: 'org'
    })
    const transformers = { list: jest.fn().mockReturnValue([processor]) }
    const integrations = {
        readForUsage: jest.fn().mockResolvedValue({ provider: 'provider' }),
        findAllInOrganizationOrTenant: jest.fn().mockResolvedValue({
            items: [
                {
                    id: selection.transformerIntegration,
                    name: 'Reader',
                    provider: 'provider',
                    features: ['knowledge', 'agent'],
                    options: { secret: 'hidden' }
                }
            ]
        })
    }
    const parsers = { validateSelection: jest.fn() }
    const service = new ApplicationSystemIntegrationService(
        transformers as never,
        integrations as never,
        parsers as never
    )
    return { service, integrations, parsers, transformers }
}
afterEach(() => jest.restoreAllMocks())
it('projects both kinds without credentials and validates each declared file type', async () => {
    const { service, parsers, transformers, integrations } = fixture()
    transformers.list.mockReturnValue([
        { ...processor, meta: { ...processor.meta, supportedFileTypes: ['pdf', 'png'] } }
    ])
    const items = await service.preflight([integration, { ...reader, fileTypes: ['pdf', 'png'] }], installation)
    expect(items[0].options).toEqual([{ ...connection, name: 'Reader', provider: 'provider' }])
    expect(items[1].options).toEqual([option])
    expect(items.map((item) => item.selected)).toEqual([connection, parser])
    expect(selectSystemIntegrations(items, {}, installation)).toEqual(refs)
    expect(integrations.readForUsage).toHaveBeenCalledWith(
        connection.integrationId,
        'bind',
        expect.objectContaining({ organizationId: 'org' }),
        expect.anything()
    )
    expect(parsers.validateSelection.mock.calls).toEqual([
        ['pdf', selection],
        ['png', selection]
    ])
})
it('requires every feature, provider and grant and degrades only required dependencies', async () => {
    const { service, integrations } = fixture()
    const items = await service.preflight([
        { ...integration, provider: 'wrong' },
        { ...integration, key: 'other', features: [IntegrationFeatureEnum.KNOWLEDGE, IntegrationFeatureEnum.SSO] }
    ])
    expect(items.map((item) => item.options)).toEqual([[], []])
    expect(await service.health([integration, reader], installation)).toBeUndefined()
    integrations.readForUsage.mockResolvedValue(null)
    expect(await service.health([integration], installation)).toEqual({
        key: 'data',
        code: 'system_integration_unavailable'
    })
    expect(await service.health([reader], {})).toEqual({ key: 'reader', code: 'system_integration_required' })
    expect(await service.health([{ ...integration, optional: true }], installation)).toBeUndefined()
    const [req] = await service.preflight([{ ...integration, optional: true }], installation)
    expect(selectSystemIntegrations([req], {}, installation)).toEqual({})
    expect(withSystemIntegrations({ resourceRefs: { ...refs, workspace: 'w' } }, {})).toEqual({ workspace: 'w' })
})
it('rejects unknown, missing, stale and mismatched selections with a stable key', async () => {
    const { service } = fixture()
    const items = await service.preflight([integration])
    for (const [key, input, existing, code] of [
        ['extra', { extra: connection }, {}, 'system_integration_unavailable'],
        ['data', { data: parser }, {}, 'system_integration_unavailable'],
        ['data', {}, {}, 'system_integration_required'],
        ['data', {}, installation, 'system_integration_unavailable']
    ] as const) {
        expect(() => selectSystemIntegrations(items, input, existing)).toThrow(
            expect.objectContaining({ response: expect.objectContaining({ code, key }) })
        )
    }
})
it('filters by metadata and integration permission rather than display names', async () => {
    const { service, transformers } = fixture()
    transformers.list.mockReturnValue([
        { ...processor, meta: { name: 'ocr', supportedFileTypes: ['pdf'] } },
        { ...processor, permissions: [] }
    ])
    expect((await service.preflight([reader]))[0].options).toEqual([])
    expect((await service.preflight([{ ...reader, providesImageText: false }]))[0].options).toHaveLength(1)
    expect(
        (await service.preflight([{ ...reader, providesImageText: false, fileTypes: ['pdf', 'png'] }]))[0].options
    ).toEqual([])
})
it('ignores invalid configurations and propagates infrastructure failures', async () => {
    const { service, parsers } = fixture()
    parsers.validateSelection.mockRejectedValue(new BadRequestException())
    expect((await service.preflight([reader]))[0].options).toEqual([])
    parsers.validateSelection.mockRejectedValue(new Error('database unavailable'))
    await expect(service.health([reader], installation)).rejects.toThrow('database unavailable')
})

it('applies declared parser pairs, preserves unrelated settings and detects drift during repair', async () => {
    const library = {
        key: 'docs',
        name: 'Docs',
        permission: 'private' as const,
        documentTransformers: { pdf: 'reader' }
    }
    const config = { knowledgebases: [library], systemIntegrations: [reader] }
    const current = {
        chunkSize: 50,
        chunkOverlap: 0,
        delimiter: null,
        parsers: { txt: { transformerType: 'text' }, pdf: { transformerType: 'old' } }
    }
    const parserConfig = applicationParserChanges(library, refs, current)
    expect(parserConfig).toEqual({ ...current, parsers: { txt: current.parsers.txt, pdf: selection } })
    expect(applicationParserChanges(library, refs, parserConfig)).toBeUndefined()
    expect(applicationParserChanges(library, {})).toBeUndefined()
    const receipt = {
        workspaceId: 'ws',
        organizationId: 'org',
        tenantId: 't',
        knowledgebaseIds: ['kb'],
        resourceRefs: { ...refs, 'knowledgebase:docs': 'kb' }
    }
    const repo = {
        findOne: jest.fn().mockResolvedValueOnce({ parserConfig: current }).mockResolvedValueOnce({ parserConfig })
    }
    const resources = new KnowledgebaseApplicationService(repo as never, {} as never)
    const libraries = new ApplicationKnowledgebasesService({} as never, resources)
    const healthy = () => libraries.healthy(receipt as never, config as never)
    expect(await healthy()).toBe(false)
    expect(await healthy()).toBe(true)
    expect(repo.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ where: { workspaceId: 'ws', organizationId: 'org', tenantId: 't', id: 'kb' } })
    )
    expect(() => assertApplicationParsers({ ...config, systemIntegrations: [integration] } as never)).toThrow(
        BadRequestException
    )
})

it('migrates all legacy library IDs before a checkpoint and keeps keyed IDs stable on reorder', () => {
    const docs = { key: 'docs', name: 'Docs', permission: 'private' as const }
    const images = { ...docs, key: 'images' }
    const ids = ['docs-id', 'images-id']
    const migrated = applicationLibraryRefs({ knowledgebaseIds: ids }, [docs, images])
    expect(migrated).toEqual({ 'knowledgebase:docs': 'docs-id', 'knowledgebase:images': 'images-id' })
    const reordered = [images, { ...docs, key: 'new' }, docs]
    expect(applicationLibraryRefs({ resourceRefs: migrated, knowledgebaseIds: ids }, reordered)).toEqual(migrated)
    const duplicate = { ...migrated, 'knowledgebase:images': 'docs-id' }
    expect(applicationLibraryRefs({ resourceRefs: duplicate }, [docs, images])).toEqual({
        'knowledgebase:docs': 'docs-id'
    })
})

it('releases only the managed parser when an optional integration is no longer eligible', () => {
    const docs = { key: 'docs', name: 'Docs', permission: 'private' as const, documentTransformers: { pdf: 'reader' } }
    const current = {
        chunkSize: 128,
        chunkOverlap: 0,
        delimiter: null,
        pdfParser: selection,
        parsers: { pdf: selection }
    }
    expect(applicationParserChanges(docs, {}, current, refs)).toEqual({ ...current, parsers: { pdf: null } })
    expect(applicationParserChanges(docs, {}, current, {})).toBeUndefined()
    for (const pdf of [
        { ...selection, transformerType: 'custom' },
        { ...selection, transformer: { pages: [1] } }
    ]) {
        expect(applicationParserChanges(docs, {}, { ...current, parsers: { pdf } }, refs)).toBeUndefined()
    }
})

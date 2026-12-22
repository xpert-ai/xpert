import { randomUUID } from 'node:crypto'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { UserType } from '@xpert-ai/contracts'
import { ProjectSetupPreviewService } from './setup-preview.service'

describe('SOP installation selection', () => {
    const tenantId = randomUUID(),
        organizationId = randomUUID(),
        userId = randomUUID()
    const projectType = { applicationKey: 'sample:studio', projectTypeKey: 'coding' }
    const base = { tenantId, organizationId, pluginName: 'sample', appName: 'studio', status: 'ready' }
    function installed(ownerUserId?: string) {
        return {
            ...base,
            id: randomUUID(),
            xpertId: randomUUID(),
            resourceRefs: { 'role:launch': randomUUID() },
            ...(ownerUserId
                ? { declaredScope: 'personal', ownerUserId, scopeKey: `personal:${organizationId}:${ownerUserId}` }
                : { declaredScope: 'organization', scopeKey: organizationId })
        }
    }
    const org = installed(),
        own = installed(userId),
        other = installed(randomUUID())
    function fixture(rows = [org, own, other], pin?: string) {
        const manager = {
            findOneOrFail: jest.fn().mockResolvedValue({ ...projectType, applicationInstallationId: pin, xperts: [] }),
            find: jest.fn(async (_, options) =>
                rows.filter((row) =>
                    options.where.some((filter: Record<string, string>) =>
                        Object.entries(filter).every(([k, v]) => Reflect.get(row, k) === v)
                    )
                )
            )
        }
        const published = {
            getAccessiblePublishedXpert: jest.fn(async (id) => ({
                id,
                organizationId,
                latest: true,
                publishAt: new Date(),
                title: 'Same name'
            }))
        }
        const target = { contributionKey: 'sample', templateRef: 'sample@1.0.0' }
        const contribution = {
            key: 'sample',
            configurations: [
                {
                    binding: { templateRef: target.templateRef },
                    template: {
                        title: 'Sample',
                        version: '1.0.0',
                        nodes: [],
                        executionAuthority: 'platform',
                        projectTypes: [projectType]
                    }
                }
            ],
            forms: [{ templateRef: target.templateRef }]
        }
        const directory = {
            entrypoints: [
                { assistant: { primary: true }, projectTypeKey: 'coding', sopKeys: ['new'] },
                { assistant: { memberKey: 'launch' }, projectTypeKey: 'coding', sopKeys: ['new'] }
            ],
            scenarios: [
                {
                    sopKey: 'new',
                    title: { en_US: 'Sample' },
                    launchAssistant: { memberKey: 'launch' },
                    targets: [target, { ...target, contributionKey: 'unknown' }]
                }
            ]
        }
        const service = new ProjectSetupPreviewService(
            { manager } as never,
            {
                resolve: async () => ({
                    ...base,
                    ...projectType,
                    binding: { kind: 'project' },
                    setupDirectory: directory
                })
            } as never,
            { assertCanManage: async () => ({ role: 'owner' }) } as never,
            published as never,
            { resolveCurrent: async (x) => x } as never,
            {
                listForActor: () => [contribution],
                getSource: () => ({ kind: 'plugin', pluginName: base.pluginName })
            } as never,
            {} as never
        )
        const preview = async (entryXpertId?: string) =>
            (
                await service.resolve(
                    pin ? { projectType, entryXpertId } : { projectType, entryXpertId, requestId: randomUUID() },
                    pin ? randomUUID() : undefined
                )
            ).preview
        return { preview, published, service, contribution }
    }
    beforeEach(() => {
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(userId)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(organizationId)
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({ id: userId, type: UserType.USER } as never)
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(undefined)
    })
    afterEach(() => jest.restoreAllMocks())
    it('partitions identical labels by installation, using only visible assigned launchers and compatible templates', async () => {
        const { service, published, contribution } = fixture()
        const result = await service.options(projectType)
        expect(result.declared).toBe(true)
        expect(result.installations).toEqual(
            [org, own].map((row) => ({
                scope: row.declaredScope,
                scenarios: [
                    {
                        sopKey: 'new',
                        title: { en_US: 'Sample' },
                        entries: [{ xpertId: row.resourceRefs['role:launch'], title: 'Same name' }],
                        targets: [
                            {
                                contributionKey: 'sample',
                                templateRef: 'sample@1.0.0',
                                title: 'Sample',
                                version: '1.0.0'
                            }
                        ]
                    }
                ]
            }))
        )
        expect(published.getAccessiblePublishedXpert.mock.calls.map((call) => call[0])).not.toContain(other.xpertId)
        contribution.forms = []
        expect(await service.options(projectType)).toEqual({ declared: true, installations: [] })
    })
    it('never substitutes the primary assistant for an unavailable launcher', async () => {
        const { service, published } = fixture([own])
        published.getAccessiblePublishedXpert.mockImplementation(async (id) => ({
            id,
            organizationId,
            latest: id === own.xpertId,
            publishAt: new Date(),
            title: 'Same name'
        }))
        expect((await service.options(projectType)).installations).toEqual([])
    })
    it.each([org, own])('keeps the primary and member of one $declaredScope installation', async (row) => {
        const { preview } = fixture()
        for (const id of [row.xpertId, row.resourceRefs['role:launch']]) {
            const result = await preview(id)
            expect(result.issues).toEqual([])
            const ids = result.entries.map((entry) => entry.xpertId).sort()
            expect(ids).toEqual([row.xpertId, row.resourceRefs['role:launch']].sort())
            expect(result.scenarios).toHaveLength(1)
        }
    })
    it('does not disclose or fall back from a different owner, missing installation or retired entry', async () => {
        const { preview, published } = fixture()
        for (const id of [other.xpertId, other.resourceRefs['role:launch'], randomUUID()]) {
            const result = await preview(id)
            expect(result.issues).toEqual([{ code: 'INSTALLATION_UNRESOLVED' }])
            expect(result.entries).toEqual([])
        }
        expect(published.getAccessiblePublishedXpert).not.toHaveBeenCalled()
    })
    it('does not move an existing project to the other scope', async () => {
        const { preview } = fixture([org, own], own.id)
        expect((await preview(org.xpertId)).issues).toEqual([{ code: 'INSTALLATION_CONFLICT' }])
        expect((await preview(own.xpertId)).issues).toEqual([])
    })
    it('rejects an ambiguous entry shared by two installations', async () => {
        const { preview } = fixture([org, { ...own, xpertId: org.xpertId }])
        expect((await preview(org.xpertId)).issues).toEqual([{ code: 'INSTALLATION_CONFLICT' }])
    })
})

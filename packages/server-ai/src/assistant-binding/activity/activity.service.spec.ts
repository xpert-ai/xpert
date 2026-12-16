import { ObservationAccessService } from '../../xpert-agent-execution/observability/observation-access.service'
import { ForbiddenException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { AssistantBindingService } from '../assistant-binding.service'
import { XpertProjectAccessService } from '../../xpert-project/services/project-access.service'
import { PublishedXpertAccessService } from '../../xpert/published-access'
import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { DataSource } from 'typeorm'
import { AssistantActivityService } from './activity.service'
import { activityQuery } from './activity.schema'
import * as observations from './activity.observation'

describe('authorized activity snapshots', () => {
    const bosi = '10000000-0000-4000-8000-000000000001'
    const assistant = '10000000-0000-4000-8000-000000000002'
    const admin = { bind: jest.fn(), assert: jest.fn() }
    const db = { query: jest.fn(), getRepository: jest.fn() }
    const bindings = { getAvailableXperts: jest.fn(), getBinding: jest.fn() }
    const projects = { readableProjects: jest.fn() }
    const published = { getAccessiblePublishedXpertFamilyIds: jest.fn() }
    let service: AssistantActivityService
    beforeAll(async () => {
        const mod = await Test.createTestingModule({
            providers: [
                AssistantActivityService,
                { provide: ObservationAccessService, useValue: admin },
                { provide: DataSource, useValue: db },
                { provide: AssistantBindingService, useValue: bindings },
                { provide: XpertProjectAccessService, useValue: projects },
                { provide: PublishedXpertAccessService, useValue: published }
            ]
        }).compile()
        service = mod.get(AssistantActivityService)
    })
    beforeEach(() => {
        jest.clearAllMocks()
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        jest.spyOn(RequestContext, 'hasPermission').mockImplementation(
            (p) => p === AIPermissionsEnum.XPERT_PROJECT_VIEW
        )
        bindings.getAvailableXperts.mockResolvedValue([
            { id: bosi, name: 'Bosi' },
            { id: assistant, name: 'Test' }
        ])
        bindings.getBinding.mockResolvedValue({ assistantId: bosi, enabled: true })
        projects.readableProjects.mockResolvedValue([])
        published.getAccessiblePublishedXpertFamilyIds.mockResolvedValue([assistant])
        db.query.mockResolvedValue([])
    })
    afterEach(() => jest.restoreAllMocks())
    it('checks scope and binding before querying any run', async () => {
        expect(activityQuery.safeParse({ scope: 'organization' }).success).toBe(false)
        bindings.getBinding.mockResolvedValue({ assistantId: bosi, enabled: false })
        await expect(service.read(bosi, activityQuery.parse({ mode: 'badges' }))).rejects.toThrow(ForbiddenException)
        await expect(service.read('10000000-0000-4000-8000-000000000003', activityQuery.parse({}))).rejects.toThrow(
            ForbiddenException
        )
        expect(db.query).not.toHaveBeenCalled()
        await expect(service.read(assistant, activityQuery.parse({}))).resolves.toMatchObject({
            host: { id: assistant }
        })
        expect(published.getAccessiblePublishedXpertFamilyIds).toHaveBeenCalledWith(assistant)
    })
    it('rejects global and project discovery from an ordinary assistant', async () => {
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        for (const settings of [{ scope: 'projects' }, { mode: 'badges' }, { assistant: bosi }]) {
            await expect(service.read(assistant, activityQuery.parse(settings))).rejects.toThrow(ForbiddenException)
        }
        expect(db.query).not.toHaveBeenCalled()
    })
    it('discovers analytics only through a verified Cloud administrator and the authorized catalog', async () => {
        const roles = jest.spyOn(RequestContext, 'hasRoles').mockReturnValue(false)
        expect(await service.analyticsCandidates(bosi)).toBeNull()
        expect(admin.bind).not.toHaveBeenCalled()
        roles.mockReturnValue(true)
        admin.bind.mockReturnValue({ tenantId: 'tenant', organizationId: 'org' })
        admin.assert.mockRejectedValueOnce(new ForbiddenException())
        await expect(service.analyticsCandidates(bosi)).rejects.toThrow(ForbiddenException)
        expect(await service.analyticsCandidates('other')).toBeNull()
        expect(db.query).not.toHaveBeenCalled()
        await service.analyticsCandidates(bosi)
        expect(db.query).toHaveBeenCalledWith(expect.stringContaining('x.id = ANY'), [
            'tenant',
            'org',
            [bosi, assistant],
            'middleware',
            'execution_observability.analytics',
            bosi
        ])
    })
    it('requires a current organization', async () => {
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('')
        await expect(service.read(bosi, activityQuery.parse({}))).rejects.toThrow(ForbiddenException)
        expect(bindings.getBinding).not.toHaveBeenCalled()
    })
    it('loads sources once for hundreds of assistants and excludes denied projects from counts and search', async () => {
        bindings.getAvailableXperts.mockResolvedValue([
            { id: bosi },
            ...Array.from({ length: 350 }, (_, i) => ({ id: String(i) }))
        ])
        db.query.mockImplementation(async (sql: string) =>
            sql.includes('FROM xpert_project_task_execution')
                ? [
                      {
                          kind: 'task',
                          id: 'hidden',
                          status: 'running',
                          project: assistant,
                          title: 'restricted',
                          updated: new Date()
                      }
                  ]
                : []
        )
        const result = await service.read(bosi, activityQuery.parse({ mode: 'badges' }))
        expect(result).toMatchObject({ active: 0, total: 0, items: [], counts: {}, incomplete: [] })
        expect(db.query).toHaveBeenCalledTimes(5)
        for (const call of db.query.mock.calls) expect(call[1]).toEqual(['tenant', 'org', 'user'])
        expect(projects.readableProjects).toHaveBeenCalledWith([assistant])
    })
    it('never loads native execution evidence for another assistant family', async () => {
        db.query.mockResolvedValueOnce([
            { kind: 'thread', assistant: bosi, status: 'busy', id: 'elsewhere', nativeId: 'a', execution: 'a' }
        ])
        const result = await service.read(assistant, activityQuery.parse({}))
        expect(result).toMatchObject({ total: 0, items: [], incomplete: [] })
        expect(db.getRepository).not.toHaveBeenCalled()
    })
    it('restricts each source before the limit and follows only exact calls and rounds for this family', async () => {
        const previous = '10000000-0000-4000-8000-000000000003'
        const round = '10000000-0000-4000-8000-000000000004'
        const selected = '10000000-0000-4000-8000-000000000005'
        published.getAccessiblePublishedXpertFamilyIds.mockResolvedValue([assistant, previous])
        db.query.mockImplementation(async (sql: string) =>
            sql.includes('FROM xpert_project_task_execution')
                ? [
                      { kind: 'task', id: 'a', linkedInvocation: 'verified', round, project: assistant },
                      { kind: 'task', id: 'b', invocation: 'unverified', round, project: assistant }
                  ]
                : []
        )
        await service.read(assistant, activityQuery.parse({ mode: 'history', selected: 'execution/' + selected }))
        expect(db.query).toHaveBeenCalledTimes(5)
        for (const [sql, args] of db.query.mock.calls) {
            const native = sql.includes("SELECT 'thread'") || sql.includes("SELECT 'task'")
            const family = native ? '$5::text[]' : '$4::text[]'
            expect(sql).toContain('ANY(' + family + ')')
            expect(sql.indexOf('ANY(' + family + ')')).toBeLessThan(sql.lastIndexOf('LIMIT 501'))
            expect(args[native ? 4 : 3]).toEqual([assistant, previous])
            if (native) expect(args[3]).toBe(selected)
            if (sql.includes("SELECT 'invocation'")) expect(args[4]).toEqual(['verified'])
            if (sql.includes("SELECT 'pipeline'")) expect(args[4]).toEqual([round])
            if (sql.includes("SELECT 'task'")) expect(sql).toContain('coalesce(e."threadId",x."threadId") AS thread')
        }
    })
    it('reports a bounded source separately from an unavailable one', async () => {
        db.query
            .mockResolvedValueOnce(
                Array.from({ length: 501 }, (_, i) => ({
                    kind: 'thread',
                    id: String(i),
                    assistant,
                    status: 'busy',
                    updated: new Date()
                }))
            )
            .mockRejectedValueOnce(new Error('service unavailable'))
        const page = await service.read(assistant, activityQuery.parse({}))
        expect(page.total).toBe(500)
        expect(page.incomplete.sort()).toEqual(['service', 'thread'])
        expect(page.limited).toEqual(['thread'])
        expect(page.scanLimit).toBe(500)
    })
    it('matches the exact current thread for controls without reading unrelated observation data', async () => {
        db.query.mockResolvedValueOnce([
            {
                kind: 'thread',
                assistant,
                id: 'branch',
                thread: 'branch',
                conversation: 'chat',
                status: 'busy',
                updated: new Date(),
                nativeId: 'current',
                execution: 'current'
            }
        ])
        const result = await service.read(bosi, activityQuery.parse({ selected: 'thread/branch' }), 'resolve')
        expect(result.items[0]).toMatchObject({ key: 'thread/branch', thread: { id: 'branch' }, run: 'current' })
        expect(db.getRepository).not.toHaveBeenCalled()
    })
    it('enriches just the default visible history detail after filtering without reading the list again', async () => {
        const observation = {
            id: 'picked',
            status: 'success' as const,
            activity: {
                lastEventAt: null,
                lastToolStartedAt: null,
                lastToolCompletedAt: null,
                lastActivityAt: null,
                coverage: 'partial' as const,
                waitState: null
            },
            assessment: { state: 'success' as const, endAt: new Date().toISOString() }
        }
        const observe = jest.spyOn(observations, 'observeActivity').mockImplementation(async (_db, _scope, rows) => {
            rows[0].observation = observation
        })
        db.query.mockResolvedValueOnce(
            ['other', 'picked', 'second'].map((id) => ({
                id,
                title: id === 'other' ? 'skip' : 'match',
                kind: 'thread',
                status: 'succeeded',
                assistant,
                nativeId: id,
                execution: id,
                updated: new Date(1)
            }))
        )
        const result = await service.read(assistant, activityQuery.parse({ mode: 'history', search: 'match' }))
        expect(observe).toHaveBeenCalledTimes(1)
        expect(observe.mock.calls[0][2].map((row) => row.id)).toEqual(['picked'])
        expect(result.items[0]).toMatchObject({ observation, primary: { observation } })
        expect(result.items[1].observation).toBeUndefined()
        expect(db.query).toHaveBeenCalledTimes(5)
    })
    it('does not even query personal sources in shared scope', async () => {
        await service.read(bosi, activityQuery.parse({ scope: 'projects' }))
        expect(db.query).toHaveBeenCalledTimes(2)
        expect(db.query.mock.calls.map((c) => c[0]).join('')).not.toMatch(
            /FROM (agent_invocation|chat_conversation|sandbox_managed_service)/
        )
    })
    it('surfaces coverage failures without returning database errors to the browser', async () => {
        db.query.mockRejectedValueOnce(new Error('private diagnostic'))
        const result = await service.read(bosi, activityQuery.parse({}))
        expect(result.incomplete).toEqual(['thread'])
        expect(JSON.stringify(result)).not.toContain('private diagnostic')
    })
})

import { agentViewFeatures } from '../../view-extension/hosts/agent-view-features'
import { Test } from '@nestjs/testing'
import { ForbiddenException, BadRequestException } from '@nestjs/common'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import {
    AGENT_WORKBENCH_SLOT,
    codingExecutionViewKey,
    SecretTokenBindingType,
    UserType,
    type XpertResolvedViewHostContext
} from '@xpert-ai/contracts'
import { ViewExtensionService } from '@xpert-ai/server-core'
import { ActivityViewProvider } from './activity.provider'
import { AssistantActivityService } from './activity.service'
import { ActivityThreadActions } from './activity.thread'

describe('built-in Activity Center remote view', () => {
    const ctx: XpertResolvedViewHostContext = {
        hostType: 'agent',
        hostId: 'assistant',
        userId: 'user',
        tenantId: 'tenant',
        organizationId: 'org',
        slots: [{ key: AGENT_WORKBENCH_SLOT, mode: 'sections', manifestPolicy: { requireFeatureActivation: true } }]
    }
    const activity = { analyticsCandidates: jest.fn(), privateScope: jest.fn(), read: jest.fn() }
    const views = { listSlotViews: jest.fn(), getViewData: jest.fn() }
    const controls = { read: jest.fn(), submit: jest.fn() }
    let provider: ActivityViewProvider
    beforeAll(async () => {
        const mod = await Test.createTestingModule({
            providers: [
                ActivityViewProvider,
                { provide: AssistantActivityService, useValue: activity },
                { provide: ActivityThreadActions, useValue: controls },
                { provide: ViewExtensionService, useValue: views }
            ]
        }).compile()
        provider = mod.get(ActivityViewProvider)
    })
    beforeEach(() => {
        jest.clearAllMocks()
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        activity.privateScope.mockResolvedValue(true)
        activity.read.mockResolvedValue({ items: [] })
    })
    afterEach(() => jest.restoreAllMocks())
    it('is activated by the host on a published Assistant without middleware', async () => {
        const [manifest] = await provider.getViewManifests(ctx, AGENT_WORKBENCH_SLOT)
        expect(manifest.activation?.requiredFeatures).toEqual(['platform.activity-center'])
        expect(agentViewFeatures({ active: true, workspaceId: 'workspace' }, [])).toEqual(
            expect.arrayContaining(manifest.activation!.requiredFeatures!)
        )
    })
    it('allows ChatKit only for a direct user binding to this exact host', async () => {
        const principal = {
            id: 'user',
            tenantId: 'tenant',
            type: UserType.USER,
            principalType: 'client_secret' as const,
            clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
            resourceScope: { kind: 'assistant' as const, xpertId: ctx.hostId },
            grantSource: { kind: 'assistant' as const }
        }
        const current = jest.spyOn(RequestContext, 'currentApiPrincipal')
        current.mockReturnValue(principal)
        expect(provider.supports(ctx)).toBe(true)
        expect(provider.supports({ ...ctx, hostId: 'other' })).toBe(false)
        current.mockReturnValue({ ...principal, grantSource: { kind: 'project', projectId: 'other' } })
        expect(provider.supports(ctx)).toBe(false)
        current.mockReturnValue({ ...principal, clientSecretBindingType: SecretTokenBindingType.PUBLIC })
        await expect(provider.getViewData(ctx, 'runs', {})).rejects.toThrow(ForbiddenException)
        expect(activity.read).not.toHaveBeenCalled()
    })
    it('registers a single on-demand workbench menu and serves the React iframe bundle', async () => {
        expect(await provider.getViewManifests(ctx, AGENT_WORKBENCH_SLOT)).toMatchObject([
            {
                key: 'runs',
                source: { provider: 'platform.activity-center' },
                workbench: { openMode: 'on-demand', menu: { enabled: true } },
                view: {
                    type: 'remote_component',
                    runtime: 'react',
                    component: { entry: 'activity-center', isolation: 'iframe' }
                },
                dataSource: { cache: { enabled: false } }
            }
        ])
        expect(await provider.getViewManifests(ctx, 'wrong')).toEqual([])
        const entry = await provider.getRemoteComponentEntry(ctx, 'runs')
        expect(entry.html).toContain('xpertai.remote_component')
        expect(entry.html).toContain('Activity Center')
    })
    it('links only to a visible plugin View activated on an authorized Assistant', async () => {
        const entry = {
            key: 'execution_observability.analytics__timeline',
            source: {
                provider: 'execution_observability.analytics',
                plugin: '@xpert-ai/plugin-execution-observability'
            },
            activation: { requiredFeatures: ['execution-observability'] }
        }
        const query = { parameters: { operation: 'analytics' } }
        activity.analyticsCandidates.mockResolvedValue([{ id: 'first' }, { id: 'second', slug: 'allowed' }])
        views.listSlotViews.mockResolvedValueOnce([{ ...entry, visible: false }]).mockResolvedValueOnce([entry])
        await expect(provider.getViewData(ctx, 'runs', query)).resolves.toEqual({
            item: { host: 'allowed', viewKey: entry.key }
        })
        views.listSlotViews.mockResolvedValue([{ ...entry, source: { ...entry.source, plugin: 'other' } }])
        await expect(provider.getViewData(ctx, 'runs', query)).resolves.toEqual({ item: { setup: true } })
        activity.analyticsCandidates.mockResolvedValueOnce(null)
        await expect(provider.getViewData(ctx, 'runs', query)).resolves.toEqual({ item: null })
        await expect(
            provider.getViewData(ctx, 'runs', { parameters: { ...query.parameters, host: 'foreign' } })
        ).rejects.toThrow(BadRequestException)
        expect(views.getViewData).not.toHaveBeenCalled()
    })
    it('derives the host from the platform and denies a forged global flag', async () => {
        await provider.getViewData(ctx, 'runs', { search: 'Codex', page: 2, parameters: { scope: 'mine' } })
        expect(activity.read).toHaveBeenCalledWith(
            'assistant',
            expect.objectContaining({ page: 2, scope: 'mine', search: 'Codex' })
        )
        await expect(provider.getViewData(ctx, 'runs', { parameters: { global: true } })).rejects.toThrow(
            BadRequestException
        )
    })
    it('blocks mismatched identities, group contexts and non-agent hosts', async () => {
        for (const wrong of [
            { userId: 'other' },
            { tenantId: 'other' },
            { organizationId: 'other' },
            { hostType: 'project' }
        ]) {
            await expect(provider.getViewManifests({ ...ctx, ...wrong }, AGENT_WORKBENCH_SLOT)).resolves.toEqual([])
        }
        activity.privateScope.mockResolvedValue(false)
        expect(await provider.getViewManifests(ctx, AGENT_WORKBENCH_SLOT)).toEqual([])
        await expect(provider.getViewData(ctx, 'runs', {})).rejects.toThrow(ForbiddenException)
        expect(activity.read).not.toHaveBeenCalled()
    })
    it('reauthorizes coding detail and strips raw inputs from the result', async () => {
        const query = { selectionId: 'invocation/demo', parameters: { mode: 'current', operation: 'evidence' } }
        await expect(provider.getViewData(ctx, 'runs', query)).rejects.toThrow(ForbiddenException)
        expect(views.getViewData).not.toHaveBeenCalled()
        activity.read.mockResolvedValue({
            items: [
                {
                    key: 'task/job',
                    project: { id: 'project' },
                    children: [{ key: query.selectionId, invocation: 'demo' }]
                }
            ]
        })
        views.getViewData.mockResolvedValue({
            item: {
                execution: { id: 'demo', workingDirectory: 'private', result: { text: 'private' } },
                activity: {
                    state: 'recording',
                    gaps: [],
                    nextCursor: 1,
                    hasMore: false,
                    items: [
                        {
                            seq: 1,
                            observedAt: 'today',
                            content: {
                                kind: 'tool',
                                input: 'private',
                                output: 'ok password=private',
                                detail: { type: 'command', command: 'private', exitCode: 0 }
                            }
                        }
                    ]
                }
            }
        })
        const reply = await provider.getViewData(ctx, 'runs', query)
        expect(activity.read).toHaveBeenCalledWith(
            ctx.hostId,
            expect.objectContaining({ selected: query.selectionId }),
            'resolve'
        )
        expect(views.getViewData).toHaveBeenCalledWith('project', 'project', codingExecutionViewKey, {
            selectionId: 'demo',
            parameters: { after: 0 }
        })
        expect(JSON.stringify(reply)).not.toContain('private')
        expect(JSON.stringify(reply)).toContain('exitCode')
        expect(JSON.stringify(reply)).toContain('[REDACTED]')
    })
    it('does not dispatch a command to another attempt', async () => {
        const input = { thread: 'child', run: '10000000-0000-4000-8000-000000000001', revision: '1', action: 'cancel' }
        activity.read.mockResolvedValue({
            items: [{ key: 'thread/child', children: [], thread: { id: 'child' }, run: 'new-run' }]
        })
        await expect(provider.executeViewAction(ctx, 'runs', 'control', { input })).rejects.toThrow(ForbiddenException)
        expect(controls.submit).not.toHaveBeenCalled()
    })
})

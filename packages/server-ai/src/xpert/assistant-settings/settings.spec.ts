import { AssistantDslService } from '../assistant-creation/dsl.service'
import { randomUUID } from 'node:crypto'
import { getRepositoryToken } from '@nestjs/typeorm'
import { Xpert } from '../xpert.entity'
import { Test } from '@nestjs/testing'
import { ConflictException, ForbiddenException } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import {
    AGENT_WORKBENCH_SLOT,
    AIPermissionsEnum,
    LanguagesEnum,
    SecretTokenBindingType,
    UserType,
    type TXpertTeamDraft,
    type XpertResolvedViewHostContext
} from '@xpert-ai/contracts'
import { IntegrationService, ViewExtensionService } from '@xpert-ai/server-core'
import { RequestContext, WorkflowTriggerRegistry } from '@xpert-ai/plugin-sdk'
import {
    isManifestActiveForContext,
    normalizeManifest
} from '../../../../server/src/view-extension/view-extension.utils'
import { draftRevision } from '../shared/draft-revision'
import { save } from './settings.schema'
import { AssistantSettingsViewProvider } from './settings.provider'
import { AssistantSharingService } from '../sharing/sharing.service'
import { AssistantSettingsService } from './settings.service'
import { AssistantConfigurationService } from '../configuration/assistant-configuration.service'
import { SettingsGraphService, mergeOptions, visibleOptions } from './graph.service'
import { ConnectorService } from '../../connector/connector.service'
import { XpertAgentService } from '../../xpert-agent/xpert-agent.service'
import { XpertService } from '../xpert.service'
import { AssistantBindingService } from '../../assistant-binding/assistant-binding.service'
import { XpertTriggerConnectionService } from '../trigger-connection/index'
import { ASSISTANT_AUTHORING_FEATURE } from '../../view-extension/hosts/agent-view-features'
import { AssistantSettingsAccessPolicy } from './settings-access.policy'
import { SETTINGS_PROVIDER } from './settings.constants'
import { XpertPublishCommand } from '../commands/index'
import { capabilityTemplateId } from '../../xpert-template/capabilities/template-capability-reference'
import { EnvironmentService } from '../../environment'

// Only the injection token is used here. The fixture supplies the middleware catalog.
jest.mock('../../xpert-agent/xpert-agent.service', () => ({
    XpertAgentService: class XpertAgentService {}
}))

const ctx: XpertResolvedViewHostContext = {
    hostType: 'agent',
    hostId: 'assistant',
    userId: 'user',
    organizationId: 'org',
    tenantId: 'tenant',
    workspaceId: 'workspace',
    permissions: [AIPermissionsEnum.XPERT_EDIT],
    assistant: { instanceId: 'assistant', currentId: 'assistant', versionIds: ['assistant'], organizationId: 'org' },
    capabilities: { features: [ASSISTANT_AUTHORING_FEATURE] },
    slots: [{ key: AGENT_WORKBENCH_SLOT, mode: 'sections', manifestPolicy: { requireFeatureActivation: true } }]
}
const draft: TXpertTeamDraft = {
    team: {
        id: 'assistant',
        agent: { key: 'main' },
        title: 'Assistant',
        features: {
            attachment: { enabled: true, type: 'url' },
            opener: { enabled: true, message: 'Hello', questions: ['Hi'] },
            suggestion: { enabled: false, prompt: '' },
            speechToText: { enabled: false },
            textToSpeech: { enabled: false }
        }
    },
    nodes: [
        {
            type: 'agent',
            key: 'main',
            entity: { key: 'main', name: 'Main', prompt: 'private prompt' },
            position: { x: 0, y: 0 }
        }
    ],
    connections: []
}
async function setup() {
    const row = {
        id: 'assistant',
        tenantId: 'tenant',
        organizationId: 'org',
        workspaceId: 'workspace',
        updatedAt: new Date(),
        draft: structuredClone(draft),
        graph: null,
        version: null,
        latest: false,
        environmentId: null,
        businessAreaId: null,
        releaseNotes: ''
    }
    const sharing = { get: jest.fn(), candidates: jest.fn(), saveSelection: jest.fn() }
    const xperts = {
        findOneByIdWithinTenant: jest.fn().mockResolvedValue(row),
        findOne: jest.fn().mockResolvedValue(row),
        assertCanAuthorById: jest.fn().mockResolvedValue(undefined),
        validateTagAssociations: jest.fn().mockResolvedValue(undefined),
        getSandboxProviders: jest.fn().mockResolvedValue([]),
        saveSettingsDraft: jest.fn().mockResolvedValue('saved'),
        allVersions: jest.fn().mockResolvedValue([]),
        setAsLatest: jest.fn(),
        repository: {
            manager: {
                getRepository: jest.fn().mockReturnValue({ find: jest.fn().mockResolvedValue([]) })
            }
        }
    }
    const bindings = {
        getBinding: jest
            .fn()
            .mockResolvedValue({ id: 'binding', assistantId: 'assistant', enabled: true, userId: 'user' }),
        upsertBindingPreference: jest.fn()
    }
    const connections = { begin: jest.fn(), complete: jest.fn(), statuses: jest.fn().mockResolvedValue([]) }
    const triggers = { list: jest.fn().mockReturnValue([]) }
    const connectors = { providerOptions: jest.fn(), selectOptions: jest.fn() }
    const integrations = { availableForUsage: jest.fn() }
    const environments = { findAll: jest.fn().mockResolvedValue({ items: [] }) }
    const commands = { execute: jest.fn() }
    const views = { listSlotViews: jest.fn() }
    const queries = { execute: jest.fn() }
    const configuration = { getCapabilities: jest.fn() }
    const module = await Test.createTestingModule({
        providers: [
            AssistantSettingsAccessPolicy,
            AssistantSettingsViewProvider,
            { provide: AssistantSharingService, useValue: sharing },
            AssistantSettingsService,
            AssistantDslService,
            SettingsGraphService,
            { provide: AssistantConfigurationService, useValue: configuration },
            { provide: WorkflowTriggerRegistry, useValue: triggers },
            { provide: ConnectorService, useValue: connectors },
            { provide: IntegrationService, useValue: integrations },
            { provide: EnvironmentService, useValue: environments },
            { provide: XpertAgentService, useValue: { getMiddlewareStrategies: () => [] } },
            { provide: ViewExtensionService, useValue: views },
            { provide: XpertService, useValue: xperts },
            { provide: AssistantBindingService, useValue: bindings },
            { provide: XpertTriggerConnectionService, useValue: connections },
            { provide: CommandBus, useValue: commands },
            { provide: QueryBus, useValue: queries }
        ]
    })
        .useMocker(() => ({}))
        .compile()
    return {
        provider: module.get(AssistantSettingsViewProvider),
        sharing,
        settings: module.get(AssistantSettingsService),
        xperts,
        views,
        queries,
        bindings,
        connections,
        triggers,
        connectors,
        integrations,
        commands,
        configuration,
        row,
        revision: draftRevision(row)
    }
}

describe('Assistant settings Workbench', () => {
    const actor = { id: 'user', type: UserType.USER, tenantId: 'tenant' }
    beforeEach(() => {
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue(actor)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        jest.spyOn(RequestContext, 'hasPermission').mockImplementation((p) => p === AIPermissionsEnum.XPERT_EDIT)
    })
    afterEach(() => jest.restoreAllMocks())

    it('normalizes an on-demand manifest without public or cached access', async () => {
        const { provider } = await setup()
        const [raw] = provider.getViewManifests(ctx, AGENT_WORKBENCH_SLOT)
        const manifest = normalizeManifest(raw, SETTINGS_PROVIDER, ctx, AGENT_WORKBENCH_SLOT)
        expect(manifest).toMatchObject({
            key: 'platform.assistant-settings__settings',
            title: { en_US: 'Assistant settings', zh_Hans: '专家设置' },
            access: { publicVisitor: 'deny' },
            activation: { requiredFeatures: [ASSISTANT_AUTHORING_FEATURE] },
            dataSource: { cache: { enabled: false } },
            workbench: { openMode: 'on-demand' }
        })
        expect(isManifestActiveForContext(manifest, ctx)).toBe(true)
        expect(isManifestActiveForContext(manifest, { ...ctx, capabilities: { features: [SETTINGS_PROVIDER] } })).toBe(
            false
        )
        expect(provider.getViewManifests({ ...ctx, permissions: [] }, AGENT_WORKBENCH_SLOT)).toEqual([])
        expect(provider.supports({ ...ctx, organizationId: 'other' })).toBe(false)
        expect(provider.supports({ ...ctx, userId: 'someone' })).toBe(false)
    })
    it('projects the current draft template without exposing its installation data or consulting the latest release', async () => {
        const { settings, row, commands } = await setup()
        const read = () => settings.data(ctx, { parameters: { resource: 'templateSetup' } })
        commands.execute.mockResolvedValue({ assistantId: row.id, routines: [] })
        await expect(read()).resolves.toMatchObject({ currentTemplate: null })
        row.draft.team.options = {
            templateSource: {
                templateId: capabilityTemplateId('@test/finance:ledger', ['reports']),
                templateKey: 'ledger',
                source: 'plugin',
                pluginDisplayName: 'Finance',
                pluginVersion: '1.2.0',
                contentHash: 'internal',
                baseline: { instructions: 'private' }
            }
        }
        await expect(read()).resolves.toEqual({
            assistantId: row.id,
            routines: [],
            currentTemplate: {
                catalogId: '@test/finance:ledger',
                key: 'ledger',
                source: 'plugin',
                provider: 'Finance',
                version: '1.2.0'
            }
        })
        row.draft.team.options = {
            templateSource: { templateId: 'report', templateKey: 'report', source: 'builtin' },
            templateDefinition: { schemaVersion: 2, manifest: { schemaVersion: 2, version: '3.0' } }
        }
        await expect(read()).resolves.toMatchObject({ currentTemplate: { catalogId: 'report', version: '3.0' } })
    })
    it('requires both a workspace and the host grant even for an editor', async () => {
        const { provider, settings, xperts } = await setup()
        for (const denied of [
            { ...ctx, workspaceId: null },
            { ...ctx, permissions: [] },
            { ...ctx, assistant: undefined }
        ]) {
            expect(provider.getViewManifests(denied, AGENT_WORKBENCH_SLOT)).toEqual([])
            await expect(settings.data(denied, {})).rejects.toThrow(ForbiddenException)
            await expect(settings.action(denied, 'save', {})).rejects.toThrow(ForbiddenException)
        }
        expect(xperts.findOneByIdWithinTenant).not.toHaveBeenCalled()
        expect(xperts.saveSettingsDraft).not.toHaveBeenCalled()
    })
    it('binds sharing data, search and atomic writes to the resolved host without publishing', async () => {
        const { provider, sharing, xperts } = await setup()
        const [manifest] = provider.getViewManifests(ctx, AGENT_WORKBENCH_SLOT)
        expect(manifest.actions).toContainEqual(expect.objectContaining({ key: 'saveSharing' }))
        expect(manifest.clientCommands?.some((command) => command.key.includes('sharing'))).toBe(false)
        sharing.get.mockResolvedValue({ users: [] })
        await expect(provider.getViewData(ctx, 'settings', { parameters: { resource: 'sharing' } })).resolves.toEqual({
            item: { users: [] }
        })
        expect(sharing.get).toHaveBeenCalledWith(ctx)
        for (const groups of [false, true]) {
            await provider.getViewData(ctx, 'settings', {
                parameters: { resource: 'sharingCandidates', groups, skip: 30, search: ' alice ' }
            })
            expect(sharing.candidates).toHaveBeenLastCalledWith(ctx, { skip: 30, search: 'alice' }, groups)
        }
        const input = {
            add: ['3fa85f64-5717-4562-b3fc-2c963f66afa7'],
            remove: [],
            groups: { groupIds: [], revision: 'prior' }
        }
        await expect(provider.executeViewAction(ctx, 'settings', 'saveSharing', { input })).resolves.toEqual({
            success: true,
            data: { saved: true }
        })
        expect(sharing.saveSelection).toHaveBeenCalledWith(ctx, input)
        expect(xperts.saveSettingsDraft).not.toHaveBeenCalled()
    })
    it('rejects sharing scope overrides, invalid selections and malformed searches', async () => {
        const { provider, sharing } = await setup()
        const input = { add: [], remove: [] }
        for (const request of [
            { input: { ...input, assistantId: 'another' } },
            { input, targetId: 'another' },
            { input, parameters: { organizationId: 'another' } },
            { input: { ...input, groups: { groupIds: [] } } },
            { input: { ...input, add: Array(101).fill('3fa85f64-5717-4562-b3fc-2c963f66afa7') } }
        ])
            await expect(provider.executeViewAction(ctx, 'settings', 'saveSharing', request)).resolves.toMatchObject({
                success: false,
                failure: { code: 'invalid' }
            })
        for (const parameters of [
            { resource: 'sharing', id: 'other' },
            { resource: 'sharingCandidates', groups: true, skip: -1 },
            { resource: 'sharingCandidates', groups: 'false', skip: 0 },
            { resource: 'sharingCandidates', groups: false, skip: 0, organizationId: 'another' }
        ])
            await expect(provider.getViewData(ctx, 'settings', { parameters })).rejects.toMatchObject({ status: 400 })
        expect(sharing.get).not.toHaveBeenCalled()
        expect(sharing.candidates).not.toHaveBeenCalled()
        expect(sharing.saveSelection).not.toHaveBeenCalled()
    })
    it('distinguishes denied sharing from transient failures and rechecks authoring before saving', async () => {
        const { provider, sharing, xperts } = await setup()
        const read = () => provider.getViewData(ctx, 'settings', { parameters: { resource: 'sharing' } })
        sharing.get.mockRejectedValueOnce(new ForbiddenException('private')).mockRejectedValueOnce(new Error('offline'))
        await expect(read()).resolves.toEqual({ item: { success: false, code: 'forbidden' } })
        await expect(read()).rejects.toThrow('offline')
        xperts.assertCanAuthorById.mockRejectedValueOnce(new ForbiddenException('private'))
        await expect(
            provider.executeViewAction(ctx, 'settings', 'saveSharing', { input: { add: [], remove: [] } })
        ).resolves.toEqual({
            success: false,
            failure: { kind: 'business', code: 'forbidden' }
        })
        expect(sharing.saveSelection).not.toHaveBeenCalled()
    })
    it('keeps the settings view available in an authorized project runtime', async () => {
        const { provider, settings } = await setup()
        const projectContext: XpertResolvedViewHostContext = {
            ...ctx,
            runtimeScope: {
                projectId: 'project',
                conversationId: null,
                dataScopeKey: 'project:project',
                workspaceFiles: { catalog: 'projects' as const, scopeId: 'project', projectId: 'project' }
            }
        }

        expect(provider.getViewManifests(projectContext, AGENT_WORKBENCH_SLOT)).toHaveLength(1)
        await expect(settings.data(projectContext, { parameters: { resource: 'assistant' } })).resolves.toBeDefined()
    })
    it('renders capability conflicts as a read-only view result without weakening the configuration guard', async () => {
        const { provider, configuration, row } = await setup()
        jest.spyOn(configuration, 'getCapabilities').mockRejectedValueOnce(
            new ConflictException('capability state changed in Studio')
        )

        const result = await provider.getViewData(ctx, 'settings', { parameters: { resource: 'capabilities' } })

        expect(result).toMatchObject({
            item: {
                conflict: { code: 'assistant_capability_conflict', message: expect.any(String) },
                options: [],
                canInstall: false,
                modelAvailable: null,
                revision: draftRevision(row)
            }
        })
        expect(result.item.reason).toEqual(result.item.conflict.message)
        expect(configuration.getCapabilities).toHaveBeenCalledWith('assistant', expect.anything(), undefined)
    })
    it('projects localized model display metadata from the authorized catalog and preserves parameter lookup', async () => {
        const { settings, queries } = await setup()
        jest.spyOn(RequestContext, 'getLanguageCode').mockReturnValue(LanguagesEnum.English)
        const connection = {
            id: 'cp',
            name: 'Research',
            apiKey: 'private',
            providerWithModels: {
                provider: 'demo',
                label: { en_US: 'Demo AI' },
                urlPrefix: 'https://example.test/api/ai-model/provider/demo',
                organizationQuery: '?organizationId=org',
                icon_small: { en_US: 'icon' },
                models: [
                    {
                        model: 'demo-v1',
                        label: 'Demo',
                        features: ['vision', 'multi-tool-call'],
                        model_properties: { context_size: '128000', token: 'private' },
                        pricing: { cost: 1 }
                    }
                ]
            }
        }
        queries.execute.mockResolvedValueOnce([connection])
        const parameters = { modelType: 'llm', model: 'demo-v1', copilotId: 'cp' }
        await expect(settings.data(ctx, { parameters: { resource: 'models', modelType: 'llm' } })).resolves.toEqual([
            {
                ...parameters,
                label: 'Demo',
                provider: 'Research',
                providerKey: 'demo',
                display: {
                    provider: {
                        id: 'demo',
                        label: 'Demo AI',
                        iconUrl: 'https://example.test/api/ai-model/provider/demo/icon_small/en_US?organizationId=org'
                    },
                    connectionName: 'Research',
                    features: ['vision', 'multi-tool-call'],
                    contextWindow: 128000
                }
            }
        ])
        queries.execute.mockResolvedValueOnce([connection]).mockResolvedValueOnce([{ name: 'temperature' }])
        await expect(settings.data(ctx, { parameters: { resource: 'rules', ...parameters } })).resolves.toEqual([
            { name: 'temperature' }
        ])
        queries.execute.mockResolvedValueOnce([])
        await expect(settings.data(ctx, { parameters: { resource: 'rules', ...parameters } })).rejects.toThrow()
    })
    it('projects presentation fields for triggers and agents without exposing provider or avatar internals', async () => {
        const { settings, triggers, row } = await setup()
        const icon = { type: 'svg', value: '<svg/>', color: 'currentColor' }
        triggers.list.mockReturnValue([{ meta: { name: 'test', icon: { ...icon, style: { width: 12 } } } }])
        const result = await settings.data(ctx, { parameters: { resource: 'assistant' } })
        expect(result).toMatchObject({ providers: [{ name: 'test', icon }] })
        expect(result).not.toHaveProperty('providers.0.icon.style')
        const avatar = { url: '/main.png', emoji: { id: 'blossom', unified: '1f33c' } }
        row.draft.team.agent.avatar = { ...avatar, emoji: { ...avatar.emoji, set: 'apple' } }
        row.draft.nodes.push({
            type: 'agent',
            key: 'helper',
            position: { x: 0, y: 0 },
            entity: { key: 'helper', avatar: { url: '/helper.png' } }
        })
        const graph = await settings.data(ctx, { parameters: { resource: 'subagents' } })
        expect(graph).toMatchObject({
            agents: [
                { key: 'main', avatar },
                { key: 'helper', avatar: { url: '/helper.png' } }
            ]
        })
        expect(graph).not.toHaveProperty('agents.0.avatar.emoji.set')
    })
    it('keeps account avatars and provider icons on authorized options and leaves profile details out', async () => {
        const { settings, connectors, integrations } = await setup()
        const icon = { type: 'emoji', value: '🔗' }
        const provider = { value: 'test', label: 'Test', icon }
        connectors.providerOptions.mockResolvedValue([{ ...provider, description: 'private' }])
        const account = { value: 'id', label: 'Test', avatarUrl: '/photo.png' }
        connectors.selectOptions.mockResolvedValue([
            { ...account, provider: 'test', description: 'private' },
            { value: 'id2', label: 'Test', provider: 'test' }
        ])
        const options = (resource: string) => settings.data(ctx, { parameters: { resource, provider: 'test' } })
        await expect(options('connectorProviders')).resolves.toEqual([provider])
        await expect(options('connectors')).resolves.toEqual([
            { ...account, icon },
            { value: 'id2', label: 'Test', icon }
        ])
        expect(connectors.selectOptions).toHaveBeenCalledWith('workspace', 'test')
        integrations.availableForUsage.mockResolvedValue([{ ...provider, avatar: '/logo.png', slug: 'private' }])
        await expect(options('integrations')).resolves.toEqual([{ ...provider, avatarUrl: '/logo.png' }])
        expect(integrations.availableForUsage).toHaveBeenCalledWith(
            expect.objectContaining({ usage: 'bind', provider: 'test' })
        )
    })
    it('uses Workbench menu labels and icons and excludes the settings view from default views', async () => {
        const { settings, views } = await setup()
        const icon = { type: 'svg', value: '<svg/>' }
        const menu = { label: { en_US: 'Code review' }, icon: { type: 'emoji', value: '💬' } }
        const source = { provider: 'example' }
        views.listSlotViews.mockResolvedValue([
            { key: 'review', source, title: 'Review', icon, workbench: { menu } },
            { key: 'files', source, title: 'Files', icon: { ...icon, style: { height: 30 } } },
            { key: 'plain', source, title: 'Plain' },
            { key: 'hidden', source, title: 'Hidden', visible: false },
            { key: 'settings', source: { provider: SETTINGS_PROVIDER } }
        ])
        await expect(settings.data(ctx, { parameters: { resource: 'views' } })).resolves.toEqual([
            { key: 'review', title: menu.label, icon: menu.icon },
            { key: 'files', title: 'Files', icon },
            { key: 'plain', title: 'Plain' }
        ])
        expect(views.listSlotViews).toHaveBeenCalledWith('agent', ctx.hostId, AGENT_WORKBENCH_SLOT, { isDraft: true })
    })
    it('accepts only a direct user grant for the exact assistant', async () => {
        const { provider } = await setup()
        const principal = {
            ...actor,
            principalType: 'client_secret' as const,
            clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
            resourceScope: { kind: 'assistant' as const, xpertId: ctx.hostId }
        }
        const current = jest.spyOn(RequestContext, 'currentApiPrincipal')
        current.mockReturnValue({ ...principal, grantSource: { kind: 'assistant' } })
        expect(provider.supports(ctx)).toBe(true)
        expect(provider.supports({ ...ctx, hostId: 'other' })).toBe(false)
        current.mockReturnValue({ ...principal, grantSource: { kind: 'project', projectId: 'project' } })
        expect(provider.supports(ctx)).toBe(false)
        current.mockReturnValue({
            ...principal,
            grantSource: { kind: 'conversation', conversationId: 'c', requesterXpertId: 'x' }
        })
        expect(provider.supports(ctx)).toBe(false)
    })
    it.each([
        { id: 'another' },
        { organizationId: 'another' },
        { tenantId: 'another' },
        { workspaceId: 'another' },
        { active: false }
    ])('rejects a stale settings target after a change to %j', async (change) => {
        const { row, settings, xperts } = await setup()
        Object.assign(row, change)
        if (change.active === false) await expect(settings.data(ctx, {})).resolves.toMatchObject({ archived: true })
        else await expect(settings.data(ctx, {})).rejects.toThrow(ForbiddenException)
        await expect(settings.action(ctx, 'save', {})).rejects.toThrow(ForbiddenException)
        expect(xperts.saveSettingsDraft).not.toHaveBeenCalled()
    })
    it('authorizes orchestration reads and batches against the bound draft and checks the revision again on save', async () => {
        const { settings, revision, xperts, row } = await setup()
        const query = { parameters: { resource: 'orchestration' } }
        expect(await settings.data(ctx, query)).toMatchObject({ revision, nodes: [{ key: 'main', primary: true }] })
        const input = {
            revision,
            changes: {},
            graph: {
                kind: 'orchestration',
                operations: [{ type: 'update', key: 'main', value: { prompt: 'changed' } }]
            }
        }
        await settings.action(ctx, 'save', input)
        expect(xperts.saveSettingsDraft).toHaveBeenCalledWith(
            row,
            expect.objectContaining({
                nodes: [expect.objectContaining({ entity: expect.objectContaining({ prompt: 'changed' }) })]
            }),
            revision
        )
        row.draft.team.title = 'Changed elsewhere'
        await expect(settings.action(ctx, 'save', input)).rejects.toMatchObject({ status: 409 })
        xperts.assertCanAuthorById.mockRejectedValue(new ForbiddenException())
        await expect(settings.data(ctx, query)).rejects.toThrow(ForbiddenException)
        await expect(settings.action(ctx, 'save', input)).rejects.toThrow(ForbiddenException)
        expect(xperts.saveSettingsDraft).toHaveBeenCalledTimes(1)
    })
    it('publishes the saved mixed revision and denies workflow operations after revocation', async () => {
        const { settings, xperts, row, commands, revision } = await setup()
        const input = {
            revision,
            changes: {},
            graph: {
                kind: 'orchestration',
                operations: [
                    {
                        type: 'createWorkflow',
                        key: 'new_1',
                        position: { x: 300, y: 0 },
                        title: 'Response',
                        config: { type: 'answer', promptTemplate: '{{human.input}}' }
                    },
                    { type: 'connectWorkflow', from: 'main', to: 'new_1' }
                ]
            }
        }
        await settings.action(ctx, 'save', input)
        row.draft = xperts.saveSettingsDraft.mock.calls[0][1]
        const current = draftRevision(row)
        expect(current).not.toBe(revision)
        expect(await settings.data(ctx, { parameters: { resource: 'orchestration' } })).toMatchObject({
            revision: current,
            workflows: [{ title: 'Response', readonly: false }],
            routes: [{ from: 'main', type: 'edge' }]
        })
        await expect(settings.action(ctx, 'publish', { revision })).rejects.toMatchObject({ status: 409 })
        await settings.action(ctx, 'publish', { revision: current })
        expect(commands.execute.mock.calls[0][0]).toMatchObject({ expectedRevision: current })
        xperts.assertCanAuthorById.mockRejectedValue(new ForbiddenException())
        await expect(settings.action(ctx, 'save', { ...input, revision: current })).rejects.toThrow(ForbiddenException)
        await expect(settings.action(ctx, 'publish', { revision: current })).rejects.toThrow(ForbiddenException)
        expect(commands.execute).toHaveBeenCalledTimes(1)
        expect(xperts.saveSettingsDraft).toHaveBeenCalledTimes(1)
    })
    it('reauthorizes data, actions and uploads after revocation', async () => {
        const { settings, xperts } = await setup()
        xperts.assertCanAuthorById.mockRejectedValue(new Error('revoked'))
        await expect(settings.data(ctx, {})).rejects.toThrow('revoked')
        await expect(settings.action(ctx, 'save', {})).rejects.toThrow('revoked')
        await expect(
            settings.avatar(ctx, { buffer: Buffer.from('abc'), mimetype: 'image/png', originalname: 'a.png' })
        ).rejects.toThrow('revoked')
        expect(xperts.saveSettingsDraft).not.toHaveBeenCalled()
    })
    it('exposes only settings and applies selected fields while preserving the graph and hidden attachment source', async () => {
        const { settings, revision, xperts } = await setup()
        const view = await settings.data(ctx, {})
        expect(JSON.stringify(view)).not.toContain('private prompt')
        await settings.action(ctx, 'save', {
            revision,
            changes: { files: { enabled: false, fileTypes: ['image'], maxNum: 5 } }
        })
        expect(xperts.saveSettingsDraft.mock.calls[0][1]).toMatchObject({
            team: { features: { attachment: { enabled: false, type: 'url', maxNum: 5 } } },
            nodes: draft.nodes
        })
    })
    it('stores only the role on the team and can explicitly pin its current model', async () => {
        const { settings, revision, xperts, queries, row } = await setup()
        const primary = { copilotId: 'cp', model: 'demo', modelType: 'llm' }
        queries.execute.mockResolvedValue([
            {
                id: 'cp',
                defaultModels: { primary },
                providerWithModels: { models: [{ model: 'demo', model_type: 'llm' }] }
            }
        ])
        await settings.action(ctx, 'save', {
            revision,
            changes: { models: { primary: null, defaultModelRole: 'primary', allowed: [] } }
        })
        row.draft = xperts.saveSettingsDraft.mock.calls[0][1]
        expect(row.draft.team).toMatchObject({
            options: { modelSelection: { defaultModelRole: 'primary' } },
            copilotModel: null,
            agent: { copilotModel: null }
        })
        await settings.action(ctx, 'save', {
            revision: draftRevision(row),
            changes: { models: { primary, allowed: [] } }
        })
        const pinned = xperts.saveSettingsDraft.mock.calls[1][1]
        expect(pinned.team.options?.modelSelection?.defaultModelRole).toBeUndefined()
        expect(pinned.team.copilotModel).toMatchObject(primary)
    })

    it('saves a model change and an agent edit together without replacing unrelated nodes', async () => {
        const { settings, revision, xperts } = await setup()
        const primary = { copilotId: 'cp', model: 'chat', modelType: 'llm' }
        await settings.action(ctx, 'save', {
            revision,
            changes: { models: { primary, allowed: [] } },
            graph: {
                kind: 'subagent',
                value: {
                    title: 'Research',
                    parentKey: 'main',
                    prompt: '',
                    description: '',
                    disableMessageHistory: true,
                    required: false,
                    copilotModel: null
                }
            }
        })
        expect(xperts.saveSettingsDraft.mock.calls[0][1]).toMatchObject({
            team: { copilotModel: primary, agent: { copilotModel: primary } },
            nodes: [draft.nodes[0], { type: 'agent', entity: { title: 'Research', copilotModel: null } }],
            connections: [{ type: 'agent', from: 'main' }]
        })
    })
    it('rejects stale edits and binds publication to the confirmed revision', async () => {
        const { settings, revision, commands, row } = await setup()
        await settings.action(ctx, 'publish', { revision })
        const call = commands.execute.mock.calls[0][0]
        expect(call).toBeInstanceOf(XpertPublishCommand)
        expect(call).toMatchObject({ id: 'assistant', newVersion: false, expectedRevision: revision })
        row.updatedAt = new Date(0)
        await expect(settings.action(ctx, 'publish', { revision })).rejects.toMatchObject({ status: 409 })
        await expect(
            settings.action(ctx, 'save', { revision, changes: { runtime: { recursionLimit: 50 } } })
        ).rejects.toMatchObject({ status: 409 })
        expect(commands.execute).toHaveBeenCalledTimes(1)
    })
    it('accepts the complete publication form and forwards its release metadata', async () => {
        const { settings, revision, commands } = await setup()
        commands.execute.mockResolvedValue({ version: '2' })
        await expect(
            settings.action(ctx, 'publish', {
                revision,
                newVersion: true,
                releaseNotes: 'A complete release note',
                environmentId: null,
                businessAreaId: null,
                marketplace: {
                    summary: 'Finance workflows',
                    businessCategories: ['finance'],
                    capabilityTags: ['workflow', 'finance']
                }
            })
        ).resolves.toEqual({ published: true, version: '2' })
        expect(commands.execute.mock.calls[0][0]).toMatchObject({
            newVersion: true,
            environmentId: null,
            notes: 'A complete release note',
            businessAreaId: null,
            expectedRevision: revision,
            marketplace: {
                summary: 'Finance workflows',
                businessCategories: ['finance'],
                capabilityTags: ['workflow', 'finance']
            }
        })
    })
    it('protects version actions to the current assistant family', async () => {
        const { settings, commands, xperts, row } = await setup()
        const versionId = randomUUID()
        xperts.findOne.mockResolvedValue({ ...row, id: versionId, latest: false })
        await expect(settings.action(ctx, 'setLatest', { versionId })).resolves.toEqual({ latest: versionId })
        expect(xperts.setAsLatest).toHaveBeenCalledWith(versionId)

        xperts.findOne.mockResolvedValue({ ...row, id: versionId, latest: true })
        await expect(settings.action(ctx, 'deleteVersion', { versionId })).rejects.toMatchObject({
            status: 403
        })
        expect(commands.execute).not.toHaveBeenCalled()
    })
    it('returns publication metadata and an explicit Business Area failure state', async () => {
        const { settings, xperts, row } = await setup()
        const businessAreas = { find: jest.fn().mockRejectedValue(new Error('temporarily unavailable')) }
        xperts.repository.manager.getRepository.mockReturnValue(businessAreas)
        await expect(settings.data(ctx, { parameters: { resource: 'publication' } })).resolves.toMatchObject({
            version: null,
            latest: false,
            businessAreaLoadFailed: true,
            businessAreas: []
        })
    })
    it('keeps personal preferences and immediate QR permissions outside the shared draft', async () => {
        const { settings, bindings, xperts, connections } = await setup()
        await settings.action(ctx, 'preferences', { bindingId: 'binding', soul: 'Personal', profile: '' })
        bindings.getBinding.mockResolvedValue({ id: 'binding', assistantId: 'other', enabled: true, userId: 'user' })
        await expect(
            settings.action(ctx, 'preferences', { bindingId: 'binding', soul: 'Personal', profile: '' })
        ).rejects.toMatchObject({ status: 403 })
        expect(bindings.upsertBindingPreference).toHaveBeenCalledTimes(1)
        await expect(settings.action(ctx, 'connection', { provider: 'qr', operation: 'begin' })).rejects.toMatchObject({
            status: 403
        })
        await expect(
            settings.action(ctx, 'connection', { provider: 'qr', operation: 'complete', session: 's' })
        ).rejects.toMatchObject({ status: 403 })
        expect(connections.begin).not.toHaveBeenCalled()
        expect(connections.complete).not.toHaveBeenCalled()
        expect(xperts.saveSettingsDraft).not.toHaveBeenCalled()
    })
    it('rejects host overrides, invalid ranges, duplicate models and undeclared graph fields', () => {
        const data = { revision: '0'.repeat(64), changes: { runtime: { recursionLimit: 100 } } }
        const model = { copilotId: 'cp', model: 'x' }
        for (const input of [
            { ...data, hostId: 'other' },
            { ...data, changes: { draft: {} } },
            { ...data, changes: { models: { primary: model, allowed: [model] } } },
            { ...data, changes: { models: { primary: { ...model, modelType: 'tts' }, allowed: [] } } },
            {
                ...data,
                changes: {
                    speech: {
                        ttsEnabled: true,
                        ttsModel: { ...model, modelType: 'llm' },
                        sttEnabled: false,
                        sttModel: null
                    }
                }
            },
            { ...data, changes: { files: { maxNum: 11, enabled: true, fileTypes: [] } } },
            { ...data, graph: { kind: 'detach', key: 'example', nodes: [] } }
        ])
            expect(save.safeParse(input).success).toBe(false)
    })
    it('omits password and undeclared fields including inside provider objects', () => {
        expect(
            visibleOptions(
                {
                    type: 'object',
                    properties: {
                        nested: {
                            type: 'object',
                            properties: {
                                label: { type: 'string' },
                                credential: { type: 'string', 'x-ui': { component: 'password' } }
                            }
                        }
                    }
                },
                { other: 'hidden', nested: { label: 'shown', credential: 'sensitive' } }
            )
        ).toEqual({ nested: { label: 'shown' } })
    })
    it('retains provider-only fields when editing a form and never reassigns hidden credentials by array index', () => {
        const schema = {
            type: 'object',
            properties: {
                name: { type: 'string' },
                accounts: {
                    type: 'array',
                    items: {
                        type: 'object',
                        properties: {
                            title: { type: 'string' },
                            secret: { type: 'string', format: 'password' }
                        }
                    }
                }
            }
        } as const
        const stored = { name: 'Old', accounts: [{ title: 'One', secret: 'hidden' }] }
        const visible = visibleOptions(schema, stored)
        expect(visible.accounts).toEqual([{ title: 'One' }])
        expect(mergeOptions(schema, stored, { ...visible, name: 'New' })).toEqual({ ...stored, name: 'New' })
        expect(() => mergeOptions(schema, stored, { accounts: [{ title: 'Other' }] })).toThrow()
        expect(() => mergeOptions(schema, stored, { accounts: [{ title: 'One', secret: 'replacement' }] })).toThrow()
    })
    it('compares the settings baseline under a row lock after asynchronous validation', async () => {
        const repository = { manager: {} }
        const module = await Test.createTestingModule({
            providers: [XpertService, { provide: getRepositoryToken(Xpert), useValue: repository }]
        })
            .useMocker(() => ({}))
            .compile()
        const service = module.get(XpertService)
        const snapshot = Object.assign(new Xpert(), { id: 'assistant', tenantId: 'tenant', organizationId: 'org' })
        const row = { ...snapshot, draft: { team: { title: 'Concurrent edit' }, nodes: [], connections: [] } }
        const locked = { findOne: jest.fn().mockResolvedValue(row), update: jest.fn() }
        Object.assign(repository.manager, {
            transaction: (fn: (manager: object) => Promise<void>) => fn({ getRepository: () => locked })
        })
        jest.spyOn(service, 'assertCanAuthorById').mockResolvedValue(undefined)
        jest.spyOn(service, 'validate').mockResolvedValue([])
        const draft = { team: { title: 'Workbench' }, nodes: [], connections: [] }
        await expect(service.saveSettingsDraft(snapshot, draft, draftRevision(snapshot))).rejects.toMatchObject({
            status: 409
        })
        expect(locked.findOne).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: 'assistant', tenantId: 'tenant', organizationId: 'org' },
                lock: { mode: 'pessimistic_write' }
            })
        )
        expect(locked.update).not.toHaveBeenCalled()
    })
})

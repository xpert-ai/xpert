import { ResolveCapabilityToolsetsQuery } from '../../xpert-toolset/queries/resolve-capability-toolsets.query'
import { RecomposeAssistantCapabilitiesHandler } from '../../xpert-template/capabilities/recompose-capabilities.handler'
import { applyAssistantMiddleware } from '@xpert-ai/plugin-sdk'
import type { IXpert } from '@xpert-ai/contracts'
import {
    RealtimeModelCatalog,
    RealtimeVoiceCapabilityProvider
} from '../../xpert-template/capabilities/realtime-voice.capability'
jest.mock('i18next', () => ({ t: (key: string) => key }))
jest.mock('@xpert-ai/plugin-sdk', () => ({
    ...jest.requireActual('@xpert-ai/plugin-sdk'),
    RequestContext: {
        isTenantScope: () => false,
        hasRole: () => false,
        hasRoles: () => true,
        currentApiPrincipal: () => null,
        currentTenantId: () => 'tenant',
        getOrganizationId: () => 'org',
        getLanguageCode: () => 'en-US'
    }
}))
jest.mock('../../sandbox/sandbox.service', () => ({ SandboxService: class {} }))
jest.mock('../xpert.service', () => ({ XpertService: class {} }))
jest.mock('../../xpert-workspace', () => ({ XpertWorkspaceAccessService: class {} }))
jest.mock('../../xpert-template/xpert-template.service', () => ({ XpertTemplateService: class {} }))
import {
    AiModelTypeEnum,
    LanguagesEnum,
    ModelFeature,
    SecretTokenBindingType,
    TXpertTeamDraft
} from '@xpert-ai/contracts'
import { ForbiddenException } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import {
    AssistantCapabilityProviderRegistry,
    IAssistantCapabilityProvider,
    RequestContext,
    hasAssistantMiddleware
} from '@xpert-ai/plugin-sdk'
import { AssistantConfigurationService } from './assistant-configuration.service'
import { XpertService } from '../xpert.service'
import { XpertWorkspaceAccessService } from '../../xpert-workspace'
import { XpertTemplateService } from '../../xpert-template/xpert-template.service'
import { AssistantCapabilityService } from '../../xpert-template/capabilities/assistant-capability.service'
import { blankAssistantTemplate } from '../../xpert-template/capabilities/blank-assistant-template'
import { parseCapabilityTemplateDraft } from '../../xpert-template/capabilities/template-draft'
import { primaryAgent } from '../../xpert-template/capabilities/capability-state'

import {
    DesktopShellCapabilityProvider,
    SandboxToolsCapabilityProvider
} from '../../xpert-template/capabilities/builtin-capabilities'
import {
    WORKSPACE_AGENTIC_MANAGEMENT_CAPABILITY,
    WorkspaceAgenticManagementCapabilityProvider
} from '../../xpert-template/capabilities/workspace-agentic-management.capability'
import { WORKSPACE_SKILLS_MANAGEMENT_MIDDLEWARE } from '../../skill-package/plugins/workspace-skills-management/constants'
import { WORKSPACE_TOOLSETS_MANAGEMENT_MIDDLEWARE } from '../../xpert-toolset/plugins/workspace-toolsets-management/constants'
import { WORKSPACE_XPERTS_MANAGEMENT_MIDDLEWARE } from '../../xpert/plugins/workspace-xperts-management/constants'
import { WORKSPACE_DATABASES_MANAGEMENT_MIDDLEWARE } from '../../xpert-table/plugins/workspace-databases-management/constants'
import { WORKSPACE_ENVIRONMENTS_MANAGEMENT_MIDDLEWARE } from '../../environment/plugins/workspace-environments-management/constants'
import { WORKSPACE_KNOWLEDGEBASES_MANAGEMENT_MIDDLEWARE } from '../../knowledgebase/plugins/workspace-knowledgebases-management/constants'
import { WORKSPACE_CONNECTORS_MANAGEMENT_MIDDLEWARE } from '../../connector/plugins/workspace-connectors-management/constants'
import { PlanModeCapabilityProvider } from '../../xpert-middleware/plan-mode/plan-mode.capability'
import { PLAN_MODE_MIDDLEWARE } from '../../xpert-middleware/plan-mode/constants'
import { RequestUserInputCapabilityProvider } from '../../xpert-middleware/request-user-input/request-user-input.capability'
import { SandboxService } from '../../sandbox/sandbox.service'
import { REQUEST_USER_INPUT_MIDDLEWARE_NAME } from '../../xpert-middleware/request-user-input/constants'
import { PROJECT_CAPABILITY, ProjectCapabilityProvider } from '../../xpert-project/plugins/project/project.capability'
import { ProjectTasksCapabilityProvider } from '../../xpert-project/plugins/project-tasks/project-tasks.capability'
import { ExecutionOverviewCapability } from '../../../../plugins/execution-observability/src/assistant.capability'
import { FEATURE as OVERVIEW, PROVIDER as ANALYTICS } from '../../../../plugins/execution-observability/src/constants'

function fixture(
    providers: IAssistantCapabilityProvider[] | ((catalog: RealtimeModelCatalog) => IAssistantCapabilityProvider[]) = []
) {
    const draft = parseCapabilityTemplateDraft(blankAssistantTemplate([]).export_data)
    draft.team.workspaceId = 'workspace'
    draft.team.copilotModel = {
        copilotId: 'provider',
        model: 'llm',
        modelType: AiModelTypeEnum.LLM,
        options: { temperature: 0.2 }
    }
    const entity = {
        id: 'expert',
        tenantId: 'tenant',
        organizationId: 'org',
        workspaceId: 'workspace',
        draft: draft as TXpertTeamDraft | null,
        graph: { nodes: draft.nodes, connections: draft.connections },
        agent: primaryAgent(draft).entity,
        options: draft.team.options,
        updatedAt: 'today',
        environmentId: 'environment'
    }
    const xperts = {
        findOne: jest.fn(async () => entity),
        getSandboxProviders: jest.fn(async () => []),
        saveDraft: jest.fn(async (_id: string, draft: TXpertTeamDraft) => {
            entity.draft = draft
        }),
        publish: jest.fn()
    }
    const access = { assertCanAuthor: jest.fn(async () => ({ workspace: { id: 'workspace', name: 'Workspace' } })) }
    const queries = {
        execute: jest.fn(
            async (_query?: unknown): Promise<unknown> => [
                {
                    id: 'provider',
                    providerWithModels: { models: [{ model: 'llm', features: [ModelFeature.TOOL_CALL] }] }
                }
            ]
        )
    }
    const catalog = new RealtimeModelCatalog(queries as unknown as QueryBus)
    const registered = typeof providers === 'function' ? providers(catalog) : providers
    const capabilities = new AssistantCapabilityService(
        { list: () => registered } as unknown as AssistantCapabilityProviderRegistry,
        queries as unknown as QueryBus,
        catalog
    )
    const service = new AssistantConfigurationService(
        xperts as unknown as XpertService,
        access as unknown as XpertWorkspaceAccessService,
        {} as XpertTemplateService,
        capabilities
    )
    return { entity, xperts, access, queries, service, catalog, capabilities }
}
const language = LanguagesEnum.English
const settings = { prompt: 'Answer concisely.', modelId: 'provider/llm', capabilities: [] }
describe('Assistant configuration authoring', () => {
    it('enables and removes execution overview through the settings draft without changing other tools or publishing', async () => {
        const { service, entity, xperts } = fixture([new ExecutionOverviewCapability()])
        const agent = primaryAgent(entity.draft).entity
        agent.prompt = 'Assistant instructions'
        agent.options = { parallelToolCalls: true }
        applyAssistantMiddleware(entity.draft, {
            provider: 'existing',
            key: 'Existing',
            title: 'Existing',
            instructions: '',
            preserveToolConcurrency: true
        })
        const original = structuredClone(entity.draft)
        const locale = jest.spyOn(RequestContext, 'getLanguageCode').mockReturnValue(LanguagesEnum.SimplifiedChinese)
        try {
            for (const selection of [[OVERVIEW], [OVERVIEW], []]) {
                const info = await service.getCapabilities('expert', LanguagesEnum.SimplifiedChinese)
                expect(info.options).toContainEqual(
                    expect.objectContaining({
                        key: OVERVIEW,
                        label: '执行总览',
                        required: false,
                        available: true,
                        guide: expect.objectContaining({ category: 'development' })
                    })
                )
                entity.draft = await service.previewCapabilities('expert', LanguagesEnum.SimplifiedChinese, {
                    revision: info.revision,
                    capabilities: selection
                })
                expect((await service.getCapabilities('expert', language)).selected).toEqual(selection)
                expect(hasAssistantMiddleware(entity.draft, ANALYTICS)).toBe(!!selection.length)
                expect(entity.draft.connections).toHaveLength(1 + selection.length)
                expect(primaryAgent(entity.draft).entity.options?.parallelToolCalls).toBe(true)
                if (selection.length) {
                    expect(entity.draft.nodes).toContainEqual(
                        expect.objectContaining({
                            entity: expect.objectContaining({ provider: ANALYTICS, required: true })
                        })
                    )
                }
            }
            expect(entity.draft.nodes).toEqual(original.nodes)
            expect(entity.draft.connections).toEqual(original.connections)
            expect(xperts.publish).not.toHaveBeenCalled()
        } finally {
            locale.mockRestore()
        }
    })

    it('accepts a ChatKit administrator session only for the assistant it is bound to', async () => {
        const { service } = fixture([new ExecutionOverviewCapability()])
        const session = jest.spyOn(RequestContext, 'currentApiPrincipal')
        try {
            for (const xpertId of ['other', 'expert']) {
                session.mockReturnValue({
                    id: 'administrator',
                    tenantId: 'tenant',
                    principalType: 'client_secret',
                    clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
                    clientSecretId: 'session',
                    resourceScope: { kind: 'assistant', xpertId }
                })
                const info = await service.getCapabilities('expert', language)
                expect(info.options).toContainEqual(
                    expect.objectContaining({ key: OVERVIEW, available: xpertId === 'expert' })
                )
                const preview = service.previewCapabilities('expert', language, {
                    revision: info.revision,
                    capabilities: [OVERVIEW]
                })
                if (xpertId === 'expert') expect(hasAssistantMiddleware(await preview, ANALYTICS)).toBe(true)
                else await expect(preview).rejects.toThrow(/administrator/)
            }
        } finally {
            session.mockRestore()
        }
    })

    it('retains a manually connected execution analysis provider when editing capabilities', async () => {
        const { service, entity } = fixture([new ExecutionOverviewCapability()])
        applyAssistantMiddleware(entity.draft, {
            provider: ANALYTICS,
            key: 'Manual',
            title: 'Manual',
            instructions: ''
        })
        const setup = await service.getCapabilities('expert', language)
        expect(setup.options).toContainEqual(expect.objectContaining({ key: OVERVIEW, required: true }))
        const edited = await service.previewCapabilities('expert', language, {
            revision: setup.revision,
            capabilities: []
        })
        expect(edited.nodes).toEqual(entity.draft.nodes)
        expect(edited.connections).toEqual(entity.draft.connections)
    })

    it('rejects unauthorized execution overview selection even when submitted directly', async () => {
        const { service } = fixture([new ExecutionOverviewCapability()])
        const roles = jest.spyOn(RequestContext, 'hasRoles').mockReturnValue(false)
        try {
            const info = await service.getCapabilities('expert', language)
            expect(info.options).toContainEqual(expect.objectContaining({ key: OVERVIEW, available: false }))
            await expect(
                service.previewCapabilities('expert', language, {
                    revision: info.revision,
                    capabilities: [OVERVIEW]
                })
            ).rejects.toThrow(/administrator/)
        } finally {
            roles.mockRestore()
        }
    })

    it('toggles project management independently while retaining the shared selector for project tasks', async () => {
        const { service, entity } = fixture([new ProjectCapabilityProvider(), new ProjectTasksCapabilityProvider()])
        primaryAgent(entity.draft).entity.prompt = 'User instructions'
        for (const selection of [
            [PROJECT_CAPABILITY],
            [PROJECT_CAPABILITY, 'project-tasks'],
            ['project-tasks'],
            [PROJECT_CAPABILITY],
            []
        ]) {
            const setup = await service.getCapabilities('expert', language)
            expect(setup.options).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({ key: PROJECT_CAPABILITY, required: false, available: true }),
                    expect.objectContaining({ key: 'project-tasks', required: false, available: true })
                ])
            )
            entity.draft = await service.previewCapabilities('expert', language, {
                revision: setup.revision,
                capabilities: selection
            })
            expect((await service.getCapabilities('expert', language)).selected).toEqual(selection)
            const selectors = entity.draft.nodes.filter(
                (node) =>
                    node.type === 'workflow' &&
                    'provider' in node.entity &&
                    node.entity.provider === 'ProjectMiddleware'
            )
            expect(selectors).toHaveLength(selection.length ? 1 : 0)
            expect(hasAssistantMiddleware(entity.draft, 'project-tasks')).toBe(selection.includes('project-tasks'))
        }
        expect(primaryAgent(entity.draft).entity.prompt).toBe('User instructions')
        expect(entity.draft.nodes).toHaveLength(1)
        expect(entity.draft.connections).toEqual([])
    })

    it('updates the primary prompt and model, preserves the graph and publishes a version', async () => {
        const { service, xperts, entity } = fixture()
        entity.draft.team.copilotModel = {
            copilotId: 'provider',
            model: 'llm',
            modelType: AiModelTypeEnum.LLM,
            options: { temperature: 0.2 }
        }
        const loaded = await service.get('expert', language)
        await service.save('expert', language, { ...settings, revision: loaded.revision })
        expect(primaryAgent(entity.draft).entity.prompt).toBe(settings.prompt)
        expect(entity.draft.team.copilotModel).toMatchObject({
            copilotId: 'provider',
            model: 'llm',
            options: { temperature: 0.2 }
        })
        expect(xperts.publish).toHaveBeenCalledWith('expert', true, 'environment', expect.any(String))
    })
    it('edits a published expert without an existing draft, then reloads the published result', async () => {
        const { service, entity } = fixture()
        entity.draft = null
        const loaded = await service.get('expert', language)
        await service.save('expert', language, { ...settings, revision: loaded.revision })
        expect(primaryAgent(entity.draft).entity.prompt).toBe(settings.prompt)
        entity.graph = { nodes: entity.draft.nodes, connections: entity.draft.connections }
        entity.options = entity.draft.team.options
        entity.draft = null
        expect((await service.get('expert', language)).prompt).toBe(settings.prompt)
    })
    it('does not expose prompts or mutate anything without current organization and authoring access', async () => {
        const { service, access, xperts, entity } = fixture()
        entity.organizationId = 'another'
        await expect(service.get('expert', language)).rejects.toBeInstanceOf(ForbiddenException)
        expect(access.assertCanAuthor).not.toHaveBeenCalled()
        entity.organizationId = 'org'
        access.assertCanAuthor.mockRejectedValue(new ForbiddenException())
        await expect(service.get('expert', language)).rejects.toBeInstanceOf(ForbiddenException)
        await expect(service.save('expert', language, { ...settings, revision: 'x' })).rejects.toBeInstanceOf(
            ForbiddenException
        )
        expect(xperts.saveDraft).not.toHaveBeenCalled()
    })
    it('rejects stale revisions and revoked models before saving', async () => {
        const { service, entity, queries, xperts } = fixture()
        const { revision } = await service.get('expert', language)
        entity.updatedAt = 'changed'
        await expect(service.save('expert', language, { ...settings, revision })).rejects.toThrow()
        entity.updatedAt = 'today'
        queries.execute.mockResolvedValue([])
        await expect(service.save('expert', language, { ...settings, revision })).rejects.toThrow()
        expect(xperts.saveDraft).not.toHaveBeenCalled()
    })
    it('rejects edits made while model validation is awaiting', async () => {
        const { service, entity, queries, xperts } = fixture()
        const { revision } = await service.get('expert', language)
        const authorized = await queries.execute()
        queries.execute.mockImplementation(async () => {
            entity.updatedAt = 'changed'
            return authorized
        })
        await expect(service.save('expert', language, { ...settings, revision })).rejects.toThrow()
        expect(xperts.saveDraft).not.toHaveBeenCalled()
    })
    it('reports a saved draft explicitly when publishing fails', async () => {
        const { service, xperts } = fixture()
        const { revision } = await service.get('expert', language)
        xperts.publish.mockRejectedValue(new Error('failure'))
        await expect(service.save('expert', language, { ...settings, revision })).rejects.toThrow()
        expect(xperts.saveDraft).toHaveBeenCalledTimes(1)
        expect(xperts.publish).toHaveBeenCalledTimes(1)
    })
})

describe('Dialog capability draft composition', () => {
    it.each(
        [['request-user-input'], ['plan-mode'], ['request-user-input', 'plan-mode']].map((capabilities) => ({
            capabilities
        }))
    )('round trips the explicit capabilities $capabilities', async ({ capabilities }) => {
        const { service, entity } = fixture([
            new RequestUserInputCapabilityProvider(),
            new PlanModeCapabilityProvider()
        ])
        const original = structuredClone(entity.draft)
        const initial = await service.getCapabilities('expert', language)
        expect(initial.options).toContainEqual(expect.objectContaining({ key: 'request-user-input', required: false }))
        expect(initial.selected).toEqual([])
        entity.draft = await service.previewCapabilities('expert', language, {
            revision: initial.revision,
            capabilities
        })
        expect(initial.options).toContainEqual(expect.objectContaining({ key: 'plan-mode', required: false }))
        expect(hasAssistantMiddleware(entity.draft, REQUEST_USER_INPUT_MIDDLEWARE_NAME)).toBe(
            capabilities.includes('request-user-input')
        )
        expect(hasAssistantMiddleware(entity.draft, PLAN_MODE_MIDDLEWARE)).toBe(capabilities.includes('plan-mode'))
        expect(entity.draft.team.features).toEqual(original.team.features)
        const enabled = await service.getCapabilities('expert', language)
        expect([...enabled.selected].sort()).toEqual([...capabilities].sort())
        const disabled = await service.previewCapabilities('expert', language, {
            revision: enabled.revision,
            capabilities: []
        })
        expect(hasAssistantMiddleware(disabled, REQUEST_USER_INPUT_MIDDLEWARE_NAME)).toBe(false)
        expect(hasAssistantMiddleware(disabled, PLAN_MODE_MIDDLEWARE)).toBe(false)
        expect(disabled.team.features).toEqual(original.team.features)
        expect(disabled.connections).toEqual(original.connections)
        expect(disabled.nodes.map(({ key }) => key)).toEqual(original.nodes.map(({ key }) => key))
        expect(primaryAgent(disabled).entity.options?.middlewares).toEqual(
            primaryAgent(original).entity.options?.middlewares
        )
        expect(primaryAgent(disabled).entity.options?.parallelToolCalls).toEqual(
            primaryAgent(original).entity.options?.parallelToolCalls
        )
    })

    it('offers realtime models before enabling calls and preserves voice when composing other capabilities', async () => {
        const { service, entity, xperts, catalog } = fixture((catalog) => [
            new RealtimeVoiceCapabilityProvider(catalog),
            new DesktopShellCapabilityProvider()
        ])
        jest.spyOn(catalog, 'list').mockResolvedValue([
            {
                id: 'provider/omni',
                label: 'Omni',
                notification: 'text',
                copilotModel: { copilotId: 'provider', model: 'omni', modelType: AiModelTypeEnum.REALTIME },
                defaultVoice: 'voice-a',
                voices: [
                    { id: 'voice-a', label: 'A' },
                    { id: 'voice-b', label: 'B' }
                ]
            }
        ])
        let setup = await service.getCapabilities('expert', language)
        expect(setup.selected).toEqual([])
        expect(setup.setup.realtimeModels[0].id).toBe('provider/omni')
        expect(setup.realtimeVoice).toBeUndefined()
        const realtimeVoice = { modelId: 'provider/omni', voice: 'voice-b' }
        entity.draft = await service.previewCapabilities('expert', language, {
            revision: setup.revision,
            capabilities: ['realtime-voice'],
            realtimeVoice
        })
        setup = await service.getCapabilities('expert', language)
        expect(setup.realtimeVoice).toEqual(realtimeVoice)
        expect(entity.draft.team.features.realtimeVoice).toMatchObject({
            enabled: true,
            voice: 'voice-b',
            copilotModel: { model: 'omni', modelType: AiModelTypeEnum.REALTIME }
        })
        entity.draft = await service.previewCapabilities('expert', language, {
            revision: setup.revision,
            capabilities: ['realtime-voice', 'desktop-shell']
        })
        setup = await service.getCapabilities('expert', language)
        expect(setup.realtimeVoice).toEqual(realtimeVoice)
        await expect(
            service.previewCapabilities('expert', language, {
                revision: setup.revision,
                capabilities: ['realtime-voice'],
                realtimeVoice: { modelId: 'provider/omni', voice: 'unknown' }
            })
        ).rejects.toThrow()
        const disabled = await service.previewCapabilities('expert', language, {
            revision: setup.revision,
            capabilities: ['desktop-shell']
        })
        expect(disabled.team.features?.realtimeVoice?.enabled).not.toBe(true)
        expect(primaryAgent(disabled).entity.copilotModel ?? disabled.team.copilotModel).toMatchObject({ model: 'llm' })
        expect(xperts.saveDraft).not.toHaveBeenCalled()
        expect(xperts.publish).not.toHaveBeenCalled()
    })

    it('composes provider changes with the capability overlay, then disables cleanly without persistence', async () => {
        const providers = [{ type: 'sandbox-a' }, { type: 'sandbox-b' }]
        const sandbox = { listProviders: async () => providers, getDefaultProviderType: async () => 'sandbox-a' }
        const { service, entity, xperts } = fixture([
            new SandboxToolsCapabilityProvider(sandbox as unknown as SandboxService)
        ])
        xperts.getSandboxProviders.mockResolvedValue(providers)
        let setup = await service.getCapabilities('expert', language)
        entity.draft = await service.previewCapabilities('expert', language, {
            revision: setup.revision,
            capabilities: ['sandbox-tools'],
            sandboxProvider: 'sandbox-a'
        })
        setup = await service.getCapabilities('expert', language)
        entity.draft = await service.previewCapabilities('expert', language, {
            revision: setup.revision,
            capabilities: ['sandbox-tools'],
            sandboxProvider: 'sandbox-b'
        })
        expect(entity.draft.team.features.sandbox).toEqual({ enabled: true, provider: 'sandbox-b' })
        setup = await service.getCapabilities('expert', language)
        await expect(
            service.previewCapabilities('expert', language, {
                revision: setup.revision,
                capabilities: ['sandbox-tools'],
                sandboxProvider: 'missing'
            })
        ).rejects.toThrow()
        const disabled = await service.previewCapabilities('expert', language, {
            revision: setup.revision,
            capabilities: []
        })
        expect(disabled.team.features.sandbox.enabled).not.toBe(true)
        expect(disabled.nodes.some((node) => node.key === 'Capability_SandboxShell')).toBe(false)
        expect(xperts.saveDraft).not.toHaveBeenCalled()
        expect(xperts.publish).not.toHaveBeenCalled()
    })

    it('composes and removes managed nodes without saving or publishing, preserving custom graph and model settings', async () => {
        const { service, entity, xperts } = fixture([new DesktopShellCapabilityProvider()])
        entity.draft.team.options = { messagePresentation: { mode: 'bubbles' } }
        const custom = {
            type: 'agent' as const,
            key: 'custom',
            position: { x: 30, y: 40 },
            entity: { key: 'custom', prompt: 'Keep me' }
        }
        entity.draft.nodes.push(custom)
        primaryAgent(entity.draft).entity.prompt = 'User-authored instructions'
        primaryAgent(entity.draft).entity.options = {}
        const before = structuredClone(entity.draft)
        const setup = await service.getCapabilities('expert', language, ['desktop-shell'])
        expect(setup.modelAvailable).toBe(true)
        expect(setup.options).toEqual([
            expect.objectContaining({ key: 'desktop-shell', required: false, available: true })
        ])
        const enabled = await service.previewCapabilities('expert', language, {
            revision: setup.revision,
            capabilities: ['desktop-shell']
        })
        expect(entity.draft).toEqual(before)
        expect(enabled.team.options.assistantCapabilities.selected).toEqual(['desktop-shell'])
        expect(enabled.nodes).toContainEqual(custom)
        expect(enabled.team.options.messagePresentation).toEqual({ mode: 'bubbles' })
        expect(enabled.team.copilotModel).toEqual(before.team.copilotModel)
        expect(enabled.nodes.some((node) => node.key === 'Capability_DesktopShell')).toBe(true)
        entity.draft = enabled
        const next = await service.getCapabilities('expert', language)
        const disabled = await service.previewCapabilities('expert', language, {
            revision: next.revision,
            capabilities: []
        })
        expect(disabled.nodes).toEqual(before.nodes)
        expect(disabled.connections).toEqual(before.connections)
        expect(disabled.team.options.assistantCapabilities.selected).toEqual([])
        expect(xperts.saveDraft).not.toHaveBeenCalled()
        expect(xperts.publish).not.toHaveBeenCalled()
    })

    it('toggles the workspace agentic management capability as one draft-safe switch', async () => {
        const { service, entity } = fixture([new WorkspaceAgenticManagementCapabilityProvider()])
        primaryAgent(entity.draft).entity.prompt = 'Workspace instructions'

        const initial = await service.getCapabilities('expert', language)
        expect(initial.options).toContainEqual(
            expect.objectContaining({
                key: WORKSPACE_AGENTIC_MANAGEMENT_CAPABILITY,
                required: false,
                available: true
            })
        )

        entity.draft = await service.previewCapabilities('expert', language, {
            revision: initial.revision,
            capabilities: [WORKSPACE_AGENTIC_MANAGEMENT_CAPABILITY]
        })
        expect(hasAssistantMiddleware(entity.draft, WORKSPACE_SKILLS_MANAGEMENT_MIDDLEWARE)).toBe(true)
        expect(hasAssistantMiddleware(entity.draft, WORKSPACE_TOOLSETS_MANAGEMENT_MIDDLEWARE)).toBe(true)
        expect(hasAssistantMiddleware(entity.draft, WORKSPACE_XPERTS_MANAGEMENT_MIDDLEWARE)).toBe(true)
        expect(hasAssistantMiddleware(entity.draft, WORKSPACE_DATABASES_MANAGEMENT_MIDDLEWARE)).toBe(true)
        expect(hasAssistantMiddleware(entity.draft, WORKSPACE_ENVIRONMENTS_MANAGEMENT_MIDDLEWARE)).toBe(true)
        expect(hasAssistantMiddleware(entity.draft, WORKSPACE_KNOWLEDGEBASES_MANAGEMENT_MIDDLEWARE)).toBe(true)
        expect(hasAssistantMiddleware(entity.draft, WORKSPACE_CONNECTORS_MANAGEMENT_MIDDLEWARE)).toBe(true)
        expect(entity.draft.team.options?.assistantCapabilities?.selected).toEqual([
            WORKSPACE_AGENTIC_MANAGEMENT_CAPABILITY
        ])

        const enabled = await service.getCapabilities('expert', language)
        entity.draft = await service.previewCapabilities('expert', language, {
            revision: enabled.revision,
            capabilities: []
        })
        expect(hasAssistantMiddleware(entity.draft, WORKSPACE_SKILLS_MANAGEMENT_MIDDLEWARE)).toBe(false)
        expect(hasAssistantMiddleware(entity.draft, WORKSPACE_TOOLSETS_MANAGEMENT_MIDDLEWARE)).toBe(false)
        expect(hasAssistantMiddleware(entity.draft, WORKSPACE_XPERTS_MANAGEMENT_MIDDLEWARE)).toBe(false)
        expect(hasAssistantMiddleware(entity.draft, WORKSPACE_DATABASES_MANAGEMENT_MIDDLEWARE)).toBe(false)
        expect(hasAssistantMiddleware(entity.draft, WORKSPACE_ENVIRONMENTS_MANAGEMENT_MIDDLEWARE)).toBe(false)
        expect(hasAssistantMiddleware(entity.draft, WORKSPACE_KNOWLEDGEBASES_MANAGEMENT_MIDDLEWARE)).toBe(false)
        expect(hasAssistantMiddleware(entity.draft, WORKSPACE_CONNECTORS_MANAGEMENT_MIDDLEWARE)).toBe(false)
        expect(entity.draft.team.options?.assistantCapabilities?.selected).toEqual([])
        expect(primaryAgent(entity.draft).entity.prompt).toBe('Workspace instructions')
    })

    it('protects manually connected Skills, Toolsets, Xperts, Databases, Environments, Knowledgebases, and Connectors middleware from capability removal', async () => {
        const { service, entity } = fixture([new WorkspaceAgenticManagementCapabilityProvider()])
        applyAssistantMiddleware(entity.draft, {
            provider: WORKSPACE_SKILLS_MANAGEMENT_MIDDLEWARE,
            key: 'Studio_WorkspaceSkills',
            title: 'Workspace skills',
            instructions: ''
        })
        applyAssistantMiddleware(entity.draft, {
            provider: WORKSPACE_TOOLSETS_MANAGEMENT_MIDDLEWARE,
            key: 'Studio_WorkspaceToolsets',
            title: 'Workspace toolsets',
            instructions: ''
        })
        applyAssistantMiddleware(entity.draft, {
            provider: WORKSPACE_XPERTS_MANAGEMENT_MIDDLEWARE,
            key: 'Studio_WorkspaceXperts',
            title: 'Workspace assistants',
            instructions: ''
        })
        applyAssistantMiddleware(entity.draft, {
            provider: WORKSPACE_DATABASES_MANAGEMENT_MIDDLEWARE,
            key: 'Studio_WorkspaceDatabases',
            title: 'Workspace databases',
            instructions: ''
        })
        applyAssistantMiddleware(entity.draft, {
            provider: WORKSPACE_ENVIRONMENTS_MANAGEMENT_MIDDLEWARE,
            key: 'Studio_WorkspaceEnvironments',
            title: 'Workspace environments',
            instructions: ''
        })
        applyAssistantMiddleware(entity.draft, {
            provider: WORKSPACE_KNOWLEDGEBASES_MANAGEMENT_MIDDLEWARE,
            key: 'Studio_WorkspaceKnowledgebases',
            title: 'Workspace knowledgebases',
            instructions: ''
        })
        applyAssistantMiddleware(entity.draft, {
            provider: WORKSPACE_CONNECTORS_MANAGEMENT_MIDDLEWARE,
            key: 'Studio_WorkspaceConnectors',
            title: 'Workspace connectors',
            instructions: ''
        })

        const setup = await service.getCapabilities('expert', language)
        expect(setup.options).toContainEqual(
            expect.objectContaining({ key: WORKSPACE_AGENTIC_MANAGEMENT_CAPABILITY, required: true })
        )
        const before = structuredClone(entity.draft)
        const result = await service.previewCapabilities('expert', language, {
            revision: setup.revision,
            capabilities: []
        })
        expect(result.nodes).toEqual(before.nodes)
        expect(result.connections).toEqual(before.connections)
    })

    it('lists an unavailable sandbox without trying to provision it, and rejects enabling it', async () => {
        const sandbox = { listProviders: jest.fn(async () => []), getDefaultProviderType: jest.fn() }
        const { service, xperts } = fixture([new SandboxToolsCapabilityProvider(sandbox as unknown as SandboxService)])
        const setup = await service.getCapabilities('expert', language)
        expect(setup.options[0]).toMatchObject({ key: 'sandbox-tools', available: false })
        await expect(
            service.previewCapabilities('expert', language, {
                revision: setup.revision,
                capabilities: ['sandbox-tools']
            })
        ).rejects.toThrow()
        expect(sandbox.getDefaultProviderType).not.toHaveBeenCalled()
        expect(xperts.saveDraft).not.toHaveBeenCalled()
    })

    it('preserves pre-existing Studio capabilities as required instead of removing them', async () => {
        const provider = new DesktopShellCapabilityProvider()
        const { service, entity } = fixture([provider])
        await provider.apply({
            draft: entity.draft,
            template: blankAssistantTemplate([]),
            language,
            loadTemplate: jest.fn()
        })
        const setup = await service.getCapabilities('expert', language)
        expect(setup.options[0].required).toBe(true)
        const result = await service.previewCapabilities('expert', language, {
            revision: setup.revision,
            capabilities: []
        })
        expect(result.nodes).toEqual(entity.draft.nodes)
    })

    it('rejects stale revisions, revoked models and unauthorized workspace access', async () => {
        const { service, entity, queries, access, xperts } = fixture([new DesktopShellCapabilityProvider()])
        const { revision } = await service.getCapabilities('expert', language)
        const input = { revision, capabilities: ['desktop-shell'] }
        entity.updatedAt = 'changed'
        await expect(service.previewCapabilities('expert', language, input)).rejects.toThrow()
        entity.updatedAt = 'today'
        queries.execute.mockResolvedValue([])
        await expect(service.previewCapabilities('expert', language, input)).rejects.toThrow()
        access.assertCanAuthor.mockRejectedValue(new ForbiddenException())
        await expect(service.getCapabilities('expert', language)).rejects.toBeInstanceOf(ForbiddenException)
        await expect(service.previewCapabilities('expert', language, input)).rejects.toBeInstanceOf(ForbiddenException)
        expect(xperts.saveDraft).not.toHaveBeenCalled()
    })

    it('detects intervening edits and Studio changes to managed contributions', async () => {
        const { service, entity, queries } = fixture([new DesktopShellCapabilityProvider()])
        const { revision } = await service.getCapabilities('expert', language)
        const authorized = await queries.execute()
        queries.execute.mockImplementation(async () => {
            entity.updatedAt = 'changed'
            return authorized
        })
        await expect(
            service.previewCapabilities('expert', language, { revision, capabilities: ['desktop-shell'] })
        ).rejects.toThrow()
        queries.execute.mockResolvedValue(authorized)
        entity.updatedAt = 'today'
        entity.draft = await service.previewCapabilities('expert', language, {
            revision,
            capabilities: ['desktop-shell']
        })
        primaryAgent(entity.draft).entity.prompt += '\nStudio edits'
        await expect(service.getCapabilities('expert', language)).rejects.toThrow('AssistantCapabilityConflict')
    })
    it('loads capability settings after Studio middleware order drift while keeping preview writes strict', async () => {
        const { service, entity } = fixture([new DesktopShellCapabilityProvider()])
        const initial = await service.getCapabilities('expert', language)
        entity.draft = await service.previewCapabilities('expert', language, {
            revision: initial.revision,
            capabilities: ['desktop-shell']
        })
        const state = entity.draft.team.options?.assistantCapabilities
        if (!state?.nodes.length) throw new Error('Expected a capability node')
        const ownedKey = state.nodes[0].key
        const agent = primaryAgent(entity.draft).entity
        agent.options = {
            ...agent.options,
            parallelToolCalls: true,
            middlewares: { ...agent.options?.middlewares, order: ['Studio_Middleware', ownedKey] }
        }

        const loaded = await service.getCapabilities('expert', language)
        expect(loaded.selected).toEqual(['desktop-shell'])
        await expect(
            service.previewCapabilities('expert', language, {
                revision: loaded.revision,
                capabilities: []
            })
        ).rejects.toThrow('AssistantCapabilityConflict')
    })
})

describe('workspace MCP capability lifecycle', () => {
    const provider: IAssistantCapabilityProvider = {
        key: 'documents',
        label: 'Documents',
        description: 'Workspace documents',
        availableForBlankAssistant: true,
        toolsets: [{ bindingKey: 'sample.documents', category: 'mcp', requiredTools: ['find_documents'] }],
        check: async () => ({ available: true }),
        apply: async ({ draft }) =>
            applyAssistantMiddleware(draft, {
                provider: 'document-observer',
                key: 'Document_Observer',
                title: 'Documents',
                instructions: 'Use document evidence.'
            })
    }
    function setup() {
        const f = fixture([provider])
        const model = {
            id: 'provider',
            providerWithModels: { models: [{ model: 'llm', features: [ModelFeature.TOOL_CALL] }] }
        }
        f.queries.execute.mockImplementation(async (query) =>
            query instanceof ResolveCapabilityToolsetsQuery
                ? [
                      {
                          requirement: provider.toolsets[0],
                          toolset: {
                              id: 'documents',
                              name: 'Documents',
                              category: 'mcp',
                              options: { capabilityBindingKey: 'sample.documents' }
                          }
                      }
                  ]
                : [model]
        )
        return f
    }
    it('previews repeatedly without saving, then removes the owned connection and observer together', async () => {
        const f = setup()
        for (const selection of [['documents'], ['documents'], [], ['documents'], []]) {
            const config = await f.service.getCapabilities('expert', language)
            const draft = await f.service.previewCapabilities('expert', language, {
                revision: config.revision,
                capabilities: selection
            })
            expect(draft.connections.filter((edge) => edge.type === 'toolset')).toHaveLength(selection.length)
            expect(draft.nodes.filter((node) => node.type === 'workflow')).toHaveLength(selection.length)
            expect(f.xperts.saveDraft).not.toHaveBeenCalled()
            expect(f.xperts.publish).not.toHaveBeenCalled()
            f.entity.draft = draft
        }
    })
    it('recomposes the persisted selection on a replacement base and preserves an explicit off choice', async () => {
        const f = setup()
        const base = structuredClone(f.entity.draft)
        const handler = new RecomposeAssistantCapabilitiesHandler(f.capabilities, {} as XpertTemplateService)
        for (const selection of [['documents'], []]) {
            const config = await f.service.getCapabilities('expert', language)
            f.entity.draft = await f.service.previewCapabilities('expert', language, {
                revision: config.revision,
                capabilities: selection
            })
            const incoming = structuredClone(base)
            primaryAgent(incoming).entity.prompt = 'New base instructions'
            const result = await handler.execute({
                installed: f.entity as unknown as IXpert,
                incoming,
                language,
                sandboxProviders: []
            })
            expect(result.team.options.assistantCapabilities.selected).toEqual(selection)
            expect(result.connections.filter((edge) => edge.type === 'toolset')).toHaveLength(selection.length)
            expect(primaryAgent(result).entity.prompt).toContain('New base instructions')
        }
    })
})

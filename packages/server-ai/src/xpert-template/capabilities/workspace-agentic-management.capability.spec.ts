import { LanguagesEnum, ModelFeature } from '@xpert-ai/contracts'
import { applyAssistantMiddleware } from '@xpert-ai/plugin-sdk'
import { blankAssistantTemplate } from './blank-assistant-template'
import { parseCapabilityTemplateDraft } from './template-draft'
import { primaryAgent, recordCapabilityState, removeCapabilityState, updateAssistantPrompt } from './capability-state'
import {
    WORKSPACE_AGENTIC_MANAGEMENT_CAPABILITY,
    WorkspaceAgenticManagementCapabilityProvider
} from './workspace-agentic-management.capability'
import { WORKSPACE_SKILLS_MANAGEMENT_MIDDLEWARE } from '../../skill-package/plugins/workspace-skills-management/constants'
import { WORKSPACE_TOOLSETS_MANAGEMENT_MIDDLEWARE } from '../../xpert-toolset/plugins/workspace-toolsets-management/constants'
import { WORKSPACE_XPERTS_MANAGEMENT_MIDDLEWARE } from '../../xpert/plugins/workspace-xperts-management/constants'
import { WORKSPACE_DATABASES_MANAGEMENT_MIDDLEWARE } from '../../xpert-table/plugins/workspace-databases-management/constants'
import { WORKSPACE_ENVIRONMENTS_MANAGEMENT_MIDDLEWARE } from '../../environment/plugins/workspace-environments-management/constants'
import { WORKSPACE_KNOWLEDGEBASES_MANAGEMENT_MIDDLEWARE } from '../../knowledgebase/plugins/workspace-knowledgebases-management/constants'
import { WORKSPACE_CONNECTORS_MANAGEMENT_MIDDLEWARE } from '../../connector/plugins/workspace-connectors-management/constants'

function middlewareProviders(draft: ReturnType<typeof parseCapabilityTemplateDraft>) {
    return draft.nodes.flatMap((node) =>
        node.type === 'workflow' && 'provider' in node.entity ? [node.entity.provider] : []
    )
}

function context() {
    const template = blankAssistantTemplate([])
    return {
        template,
        draft: parseCapabilityTemplateDraft(template.export_data),
        language: LanguagesEnum.English,
        loadTemplate: jest.fn()
    }
}

describe('workspace agentic management capability', () => {
    it('is optional, quick-creatable, and requires tool calling', () => {
        const provider = new WorkspaceAgenticManagementCapabilityProvider()
        expect(provider.key).toBe(WORKSPACE_AGENTIC_MANAGEMENT_CAPABILITY)
        expect(provider.availableForBlankAssistant).toBe(true)
        expect(provider.supportsQuickCreation).toBe(true)
        expect(provider.requiredModelFeatures).toEqual([ModelFeature.TOOL_CALL])
    })

    it('composes Skills, Toolsets/MCP, Xperts, Databases, Environments, Knowledgebases, and Connectors middleware idempotently', async () => {
        const provider = new WorkspaceAgenticManagementCapabilityProvider()
        const input = context()

        expect(provider.isEnabled(input.draft)).toBe(false)
        await expect(provider.check()).resolves.toEqual({ available: true })
        await provider.apply(input)
        const once = structuredClone(input.draft)

        expect(provider.isEnabled(input.draft)).toBe(true)
        expect(input.draft.nodes).toHaveLength(8)
        expect(middlewareProviders(input.draft)).toEqual([
            WORKSPACE_SKILLS_MANAGEMENT_MIDDLEWARE,
            WORKSPACE_TOOLSETS_MANAGEMENT_MIDDLEWARE,
            WORKSPACE_XPERTS_MANAGEMENT_MIDDLEWARE,
            WORKSPACE_DATABASES_MANAGEMENT_MIDDLEWARE,
            WORKSPACE_ENVIRONMENTS_MANAGEMENT_MIDDLEWARE,
            WORKSPACE_KNOWLEDGEBASES_MANAGEMENT_MIDDLEWARE,
            WORKSPACE_CONNECTORS_MANAGEMENT_MIDDLEWARE
        ])
        expect(input.draft.connections.map((edge) => edge.to)).toEqual([
            'Capability_WorkspaceSkillsManagement',
            'Capability_WorkspaceToolsetsManagement',
            'Capability_WorkspaceXpertsManagement',
            'Capability_WorkspaceDatabasesManagement',
            'Capability_WorkspaceEnvironmentsManagement',
            'Capability_WorkspaceKnowledgebasesManagement',
            'Capability_WorkspaceConnectorsManagement'
        ])

        await provider.apply(input)
        expect(input.draft).toEqual(once)
    })

    it('fills a missing middleware without duplicating the existing one', async () => {
        const provider = new WorkspaceAgenticManagementCapabilityProvider()
        const input = context()
        applyAssistantMiddleware(input.draft, {
            provider: WORKSPACE_SKILLS_MANAGEMENT_MIDDLEWARE,
            key: 'Studio_WorkspaceSkills',
            title: 'Workspace skills',
            instructions: ''
        })

        expect(provider.isEnabled(input.draft)).toBe(false)
        await provider.apply(input)
        expect(provider.isEnabled(input.draft)).toBe(true)
        expect(input.draft.nodes.filter((node) => node.type === 'workflow')).toHaveLength(7)
        expect(middlewareProviders(input.draft)).toEqual([
            WORKSPACE_SKILLS_MANAGEMENT_MIDDLEWARE,
            WORKSPACE_TOOLSETS_MANAGEMENT_MIDDLEWARE,
            WORKSPACE_XPERTS_MANAGEMENT_MIDDLEWARE,
            WORKSPACE_DATABASES_MANAGEMENT_MIDDLEWARE,
            WORKSPACE_ENVIRONMENTS_MANAGEMENT_MIDDLEWARE,
            WORKSPACE_KNOWLEDGEBASES_MANAGEMENT_MIDDLEWARE,
            WORKSPACE_CONNECTORS_MANAGEMENT_MIDDLEWARE
        ])
    })

    it('removes only its recorded contribution and preserves user prompt edits', async () => {
        const provider = new WorkspaceAgenticManagementCapabilityProvider()
        const input = context()
        const before = structuredClone(input.draft)
        await provider.apply(input)
        recordCapabilityState(before, input.draft, [provider.key])
        updateAssistantPrompt(input.draft, 'Keep these instructions')

        const restored = removeCapabilityState(input.draft)
        expect(provider.isEnabled(restored)).toBe(false)
        expect(restored.nodes).toHaveLength(1)
        expect(restored.connections).toEqual([])
        expect(primaryAgent(restored).entity.prompt).toBe('Keep these instructions')
    })

    it('fails closed when a managed middleware was edited', async () => {
        const provider = new WorkspaceAgenticManagementCapabilityProvider()
        const input = context()
        const before = structuredClone(input.draft)
        await provider.apply(input)
        recordCapabilityState(before, input.draft, [provider.key])
        const managed = input.draft.nodes.find((node) => node.type === 'workflow')
        if (managed?.type !== 'workflow') throw new Error('Expected managed middleware')
        managed.entity.title = 'Edited in Studio'

        expect(() => removeCapabilityState(input.draft)).toThrow()
    })
})

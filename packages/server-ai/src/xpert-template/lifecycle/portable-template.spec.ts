import {
    IWFNMiddleware,
    WorkflowNodeTypeEnum,
    TXpertTeamDraft,
    TemplateUpgradeInput,
    SKILL_ENGINEERING_MIDDLEWARE_NAME,
    SKILL_FEEDBACK_MIDDLEWARE_NAME
} from '@xpert-ai/contracts'
import {
    PortableTemplate,
    portableDraft,
    portableTemplate as project,
    portableTemplateSchema
} from './portable-template'
import { connectorTemplatePolicy } from '../../xpert-middleware/connector-template-policy'
import { skillsTemplatePolicy } from '../../skill-package/plugins/skills-middleware/template-policy'
import { MiddlewareTemplateResolver } from './portable-middleware'
import { templateBaseline as baseline } from './template-baseline'
import { mergeTemplateUpgrade as merge } from '../../xpert/template-lifecycle/template-upgrade-merge'

const resolve: MiddlewareTemplateResolver = (provider) =>
    ({
        SandboxFile: { provider: 'SandboxFile' },
        SkillEngineering: { provider: 'SkillEngineering' },
        SkillFeedback: { provider: 'SkillFeedback' },
        ConnectorMiddleware: { provider: 'ConnectorMiddleware', template: connectorTemplatePolicy },
        skillsMiddleware: { provider: 'skillsMiddleware', template: skillsTemplatePolicy }
    })[provider]
const portableTemplate = (draft: TXpertTeamDraft) => project(draft, resolve)
const templateBaseline = (dsl: string) => baseline(dsl, resolve)
const mergeTemplateUpgrade = (draft: TXpertTeamDraft, incoming: PortableTemplate, input: TemplateUpgradeInput) =>
    merge(draft, incoming, input, resolve)

const content = () =>
    portableTemplateSchema.parse({
        presentation: { title: 'Office', description: '', starters: [] },
        instructions: {
            primary: 'primary',
            agents: [
                { key: 'primary', name: 'office', title: 'Office', description: '', prompt: 'Original instructions' }
            ]
        },
        runtime: {
            sandbox: true,
            middleware: [{ key: 'files', provider: 'SandboxFile', required: true, tools: { sandbox_read_file: true } }],
            connections: [{ from: 'primary', to: 'files', type: 'workflow', required: true }]
        },
        definition: {
            metadata: {
                schemaVersion: 2,
                dependencies: { skills: [{ pluginName: '@test/office', componentKey: 'getting-started' }] }
            },
            policy: { default: 'approve', rules: [] }
        }
    })
describe('portable template projection and merge', () => {
    it('keeps declared instructions, runtime, dependencies and policy round-trip', () => {
        expect(portableTemplate(portableDraft(content())).content).toEqual(content())
    })
    it('resolves localized team and agent text before validating the portable schema', () => {
        const draft = portableDraft(content())
        Object.assign(draft.team, {
            title: { en_US: 'Office', zh_Hans: '办公助手' },
            description: { en_US: 'Office support', zh_Hans: '办公支持' }
        })
        const agent = draft.nodes.find((node) => node.type === 'agent')
        if (!agent || agent.type !== 'agent') throw new Error('Agent node required')
        Object.assign(agent.entity, {
            title: { en_US: 'Office', zh_Hans: '办公助手' },
            description: { en_US: 'Office support', zh_Hans: '办公支持' }
        })

        const projected = project(draft, resolve, 'zh-Hans').content
        expect(projected.presentation).toMatchObject({ title: '办公助手', description: '办公支持' })
        expect(projected.instructions.agents[0]).toMatchObject({ title: '办公助手', description: '办公支持' })
    })
    it('preserves the declared sandbox provider through projection and runtime replacement', () => {
        const draft = portableDraft(content())
        draft.team.features = { ...draft.team.features, sandbox: { enabled: true, provider: 'nsjail' } }

        const projected = project(draft, resolve).content
        expect(projected.runtime.sandboxProvider).toBe('nsjail')
        expect(portableDraft(projected).team.features?.sandbox).toEqual({ enabled: true, provider: 'nsjail' })

        const incoming = content()
        incoming.runtime.sandboxProvider = 'nsjail'
        const merged = mergeTemplateUpgrade(draft, incoming, {
            revision: 'r',
            sourceHash: 's',
            choices: { runtime: 'replace' }
        })
        expect(merged.team.features?.sandbox).toEqual(expect.objectContaining({ enabled: true, provider: 'nsjail' }))
    })
    describe.each([
        { provider: SKILL_ENGINEERING_MIDDLEWARE_NAME, tool: 'skill_engineering_author' },
        { provider: SKILL_FEEDBACK_MIDDLEWARE_NAME, tool: 'skill_feedback_submit' }
    ] as const)('$provider portable capability', ({ provider, tool }) => {
        const skillContent = () => {
            const value = content()
            value.runtime.middleware.push({
                key: 'skill',
                provider,
                required: true,
                tools: { [tool]: false },
                options: {}
            })
            value.runtime.connections.push({ from: 'primary', to: 'skill', type: 'workflow', required: true })
            return value
        }
        const skillNode = (draft: TXpertTeamDraft): IWFNMiddleware => {
            const node = draft.nodes.find((item) => item.key === 'skill')
            if (node?.type !== 'workflow' || node.entity.type !== WorkflowNodeTypeEnum.MIDDLEWARE)
                throw new Error('Skill middleware required')
            return node.entity as IWFNMiddleware
        }
        it('round-trips required nodes, connections and disabled tools through the publication schema', () => {
            const value = skillContent()
            const published = portableTemplateSchema.parse(JSON.parse(JSON.stringify(value)))
            const draft = portableDraft(published)
            expect(skillNode(draft).tools).toEqual({ [tool]: false })
            expect(portableTemplate(draft)).toMatchObject({ content: value, blocked: [] })
            expect(templateBaseline(JSON.stringify(draft))).toEqual(
                expect.objectContaining({ runtime: expect.stringMatching(/^[a-f0-9]{64}$/) })
            )
        })
        it('normalizes structured tool switches without enabling disabled tools', () => {
            const draft = portableDraft(skillContent())
            skillNode(draft).tools = { [tool]: { enabled: false }, enabledTool: { enabled: true }, defaultTool: {} }
            expect(portableTemplate(draft).content.runtime.middleware.find((node) => node.key === 'skill')).toEqual({
                key: 'skill',
                provider,
                required: true,
                tools: { [tool]: false, enabledTool: true, defaultTool: true },
                options: {}
            })
        })
        it('blocks extra options and excludes them from the projected template', () => {
            const draft = portableDraft(skillContent())
            skillNode(draft).options = { token: 'PRIVATE_TOKEN', projectId: 'PRIVATE_PROJECT' }
            const projected = portableTemplate(draft)
            expect(projected.blocked).toEqual([expect.stringContaining('skill:')])
            expect(JSON.stringify(projected.content)).not.toContain('PRIVATE_')
            expect(templateBaseline(JSON.stringify(draft))).toBeUndefined()
        })
        it('installs skill runtime on upgrade only when runtime replacement is selected', () => {
            const current = portableDraft(content())
            current.team.id = 'local-assistant'
            current.team.organizationId = 'local-organization'
            const incoming = skillContent()
            const keep = mergeTemplateUpgrade(current, incoming, {
                revision: 'r',
                sourceHash: 's',
                choices: { runtime: 'keep' }
            })
            expect(keep.nodes).toEqual(current.nodes)
            const replace = mergeTemplateUpgrade(current, incoming, {
                revision: 'r',
                sourceHash: 's',
                choices: { runtime: 'replace' }
            })
            expect(skillNode(replace).tools).toEqual({ [tool]: false })
            expect(portableTemplate(replace)).toMatchObject({ content: incoming, blocked: [] })
            expect(replace.team.id).toBe('local-assistant')
            expect(replace.team.organizationId).toBe('local-organization')
            expect(current.nodes.some((node) => node.key === 'skill')).toBe(false)
        })
    })
    it('excludes local model, identities, connector accounts and generated skill IDs', () => {
        const draft = portableDraft(content())
        draft.team.id = 'PRIVATE_ASSISTANT'
        draft.team.organizationId = 'PRIVATE_ORG'
        draft.team.copilotModel = { copilotId: 'PRIVATE_MODEL', model: 'test' }
        draft.team.options.templateDependencyLocks = []
        draft.nodes.push({
            key: 'connector',
            type: 'workflow',
            position: { x: 0, y: 0 },
            entity: {
                id: 'connector',
                key: 'connector',
                type: WorkflowNodeTypeEnum.MIDDLEWARE,
                provider: 'ConnectorMiddleware',
                options: { provider: 'test-provider', connectorId: 'PRIVATE_ACCOUNT' }
            } as IWFNMiddleware
        })
        draft.nodes.push({
            key: 'skills',
            type: 'workflow',
            position: { x: 0, y: 0 },
            entity: {
                id: 'skills',
                key: 'skills',
                type: WorkflowNodeTypeEnum.MIDDLEWARE,
                provider: 'skillsMiddleware',
                options: { skills: ['PRIVATE_SKILL'] }
            } as IWFNMiddleware
        })
        const result = portableTemplate(draft)
        expect(result.blocked).toEqual([])
        expect(JSON.stringify(result.content)).not.toContain('PRIVATE_')
        expect(result.content.definition.policy.default).toBe('approve')
    })
    it('blocks unregistered providers instead of sharing arbitrary config', () => {
        const draft = portableDraft(content())
        draft.nodes.push({
            key: 'private',
            type: 'workflow',
            position: { x: 0, y: 0 },
            entity: {
                id: 'private',
                key: 'private',
                type: WorkflowNodeTypeEnum.MIDDLEWARE,
                provider: 'CustomProvider',
                options: { password: 'secret' }
            } as IWFNMiddleware
        })
        expect(portableTemplate(draft).blocked).toEqual([expect.stringContaining('private:')])
        expect(JSON.stringify(portableTemplate(draft).content)).not.toContain('secret')
        expect(templateBaseline(JSON.stringify(draft))).toBeUndefined()
    })
    it('records section hashes only for supported graphs', () => {
        expect(templateBaseline(JSON.stringify(portableDraft(content())))).toEqual(
            expect.objectContaining({ instructions: expect.stringMatching(/^[a-f0-9]{64}$/) })
        )
    })
    it('keeps instance identity, models and user instruction when chosen', () => {
        const current = portableDraft(content())
        current.team.id = 'identity'
        current.team.name = 'instance-name'
        current.team.copilotModel = { copilotId: 'configured-model', model: 'local' }
        current.team.options.templateSource = { templateId: 'shared-a', templateKey: 'shared-a' }
        const incoming = content()
        incoming.instructions.agents[0].prompt = 'Changed'
        incoming.presentation.title = 'New title'
        const next = mergeTemplateUpgrade(current, incoming, {
            revision: 'r',
            sourceHash: 's',
            choices: { presentation: 'replace', instructions: 'keep' }
        })
        expect(next.team.id).toBe('identity')
        expect(next.team.name).toBe('instance-name')
        expect(next.team.copilotModel).toEqual(current.team.copilotModel)
        expect(next.team.title).toBe('New title')
        expect(next.nodes.find((node) => node.type === 'agent').entity).toEqual(current.nodes[0].entity)
        expect(current.team.title).toBe('Office')
    })
    it('replaces instructions in place with primary Agent and model binding intact', () => {
        const current: TXpertTeamDraft = portableDraft(content())
        if (current.nodes[0].type === 'agent')
            current.nodes[0].entity.copilotModel = { copilotId: 'model', model: 'local' }
        const incoming = content()
        incoming.instructions.agents[0].prompt = 'Updated instructions'
        const result = mergeTemplateUpgrade(current, incoming, {
            revision: 'r',
            sourceHash: 's',
            choices: { instructions: 'replace' }
        })
        const agent = result.nodes.find((node) => node.type === 'agent')
        expect(agent.entity).toEqual(
            expect.objectContaining({
                prompt: 'Updated instructions',
                copilotModel: { copilotId: 'model', model: 'local' }
            })
        )
    })
})

import { Test } from '@nestjs/testing'
import { DiscoveryModule } from '@nestjs/core'
import { IWFNMiddleware, WorkflowNodeTypeEnum } from '@xpert-ai/contracts'
import {
    AgentMiddlewareRegistry,
    IAgentMiddlewareStrategy,
    AgentMiddlewareTemplatePolicy,
    StrategyBus,
    RequestContext,
    MiddlewareTemplateOptions
} from '@xpert-ai/plugin-sdk'
import i18next from 'i18next'
import { z } from 'zod'
import { portableDraft, portableTemplate, portableTemplateSchema } from './portable-template'
import { restoreTemplateMiddleware, MiddlewareTemplateResolver } from './portable-middleware'
import { mergeTemplateUpgrade } from '../../xpert/template-lifecycle/template-upgrade-merge'
import { connectorTemplatePolicy } from '../../xpert-middleware/connector-template-policy'
import { skillsTemplatePolicy } from '../../skill-package/plugins/skills-middleware/template-policy'

function content(provider = 'Example', options: MiddlewareTemplateOptions = { precision: 6 }) {
    return portableTemplateSchema.parse({
        presentation: { title: 'Example', description: '', starters: [] },
        instructions: {
            primary: 'agent',
            agents: [{ key: 'agent', name: 'example', title: '', description: '', prompt: '' }]
        },
        runtime: {
            sandbox: false,
            middleware: [{ key: 'tools', provider, options, required: true, tools: { convert: false } }],
            connections: [{ from: 'agent', to: 'tools', type: 'workflow', required: true }]
        },
        definition: { metadata: { schemaVersion: 2 } }
    })
}
function middleware(draft: ReturnType<typeof portableDraft>) {
    const node = draft.nodes.find((item) => item.key === 'tools')
    if (node?.type !== 'workflow' || node.entity.type !== WorkflowNodeTypeEnum.MIDDLEWARE)
        throw new Error('Missing middleware')
    return node.entity as IWFNMiddleware
}
const options = z.object({ precision: z.number().int().min(0).max(8) }).strict()
const instance = options.extend({ accountId: z.string().optional() })
const examplePolicy: AgentMiddlewareTemplatePolicy = {
    kind: 'options',
    exportOptions(value) {
        return { precision: instance.parse(value).precision }
    },
    importOptions(value) {
        return options.parse(value)
    }
}
const resolve: MiddlewareTemplateResolver = (provider) =>
    ({
        Example: { provider: 'Example', template: examplePolicy },
        ConnectorMiddleware: { provider: 'ConnectorMiddleware', template: connectorTemplatePolicy },
        skillsMiddleware: { provider: 'skillsMiddleware', template: skillsTemplatePolicy }
    })[provider]

beforeAll(() => i18next.init({ lng: 'en', resources: {} }))

describe('provider-owned template portability', () => {
    it('uses the existing scoped registry for an arbitrary plugin without creating runtime tools', async () => {
        const module = await Test.createTestingModule({
            imports: [DiscoveryModule],
            providers: [StrategyBus, AgentMiddlewareRegistry]
        }).compile()
        try {
            await module.init()
            const registry = module.get(AgentMiddlewareRegistry)
            const createMiddleware = jest.fn()
            const strategy: IAgentMiddlewareStrategy = {
                meta: { name: 'Example', label: { en_US: 'Example' } },
                createMiddleware
            }
            registry.register(
                'Example',
                strategy,
                { kind: 'plugin', pluginName: '@test/example', scopeKey: 'org-a' },
                { template: examplePolicy }
            )
            jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org-a')
            const scoped: MiddlewareTemplateResolver = (provider) => registry.findDefinition(provider)
            const draft = portableDraft(content())
            middleware(draft).options.accountId = 'PRIVATE_ACCOUNT'
            expect(portableTemplate(draft, scoped)).toMatchObject({ content: content(), blocked: [] })
            expect(middleware(restoreTemplateMiddleware(portableDraft(content()), scoped)).options).toEqual({
                precision: 6
            })
            expect(createMiddleware).not.toHaveBeenCalled()
            jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org-b')
            expect(portableTemplate(draft, scoped).blocked).toEqual([expect.stringContaining('Example')])
            registry.register(
                'Example',
                { ...strategy },
                { kind: 'plugin', pluginName: '@test/example', scopeKey: 'org-b' }
            )
            const empty = content('Example', {})
            expect(portableTemplate(portableDraft(empty), scoped)).toMatchObject({ content: empty, blocked: [] })
            expect(middleware(restoreTemplateMiddleware(portableDraft(empty), scoped)).options).toEqual({})
            expect(portableTemplate(draft, scoped).blocked).toEqual([expect.stringContaining('migration policy')])
            expect(createMiddleware).not.toHaveBeenCalled()
            registry.remove('org-b', '@test/example')
            expect(() => restoreTemplateMiddleware(portableDraft(empty), scoped)).toThrow('unavailable')
        } finally {
            jest.restoreAllMocks()
            await module.close()
        }
    })

    it('reads stored templates without plugins but blocks publication and restoration without registered providers', () => {
        const stored = portableTemplateSchema.parse(JSON.parse(JSON.stringify(content())))
        const draft = portableDraft(stored)
        expect(middleware(draft).provider).toBe('Example')
        expect(portableTemplate(draft, () => undefined).blocked).toEqual([expect.stringContaining('Example')])
        expect(() => restoreTemplateMiddleware(draft, () => undefined)).toThrow('Example')
    })

    it('rejects malformed imported options and never exposes provider validation input', () => {
        expect(() => restoreTemplateMiddleware(portableDraft(content('Example', { precision: 99 })), resolve)).toThrow(
            'configuration'
        )
        const unsafe = portableDraft(content('Example', { precision: 6, token: 'PRIVATE_TOKEN' }))
        expect(() => restoreTemplateMiddleware(unsafe, resolve)).toThrow('configuration')
        const projection = portableTemplate(unsafe, resolve)
        expect(projection.blocked).toHaveLength(1)
        expect(JSON.stringify(projection)).not.toContain('PRIVATE_TOKEN')
        expect(() =>
            restoreTemplateMiddleware(
                portableDraft(content('ConnectorMiddleware', { provider: 'mail', connectorId: 'foreign-account' })),
                resolve
            )
        ).toThrow('configuration')
    })

    describe('registered providers without a custom policy', () => {
        const noOptions: MiddlewareTemplateResolver = (provider) => ({ provider })

        it.each([undefined, {}])('round-trips empty options (%p) and preserves node and tool settings', (value) => {
            const expected = content('AnyTools', {})
            const draft = portableDraft(expected)
            middleware(draft).options = value
            expect(portableTemplate(draft, noOptions)).toMatchObject({ content: expected, blocked: [] })
            const restored = restoreTemplateMiddleware(draft, noOptions)
            expect(middleware(restored)).toMatchObject({ provider: 'AnyTools', options: {}, tools: { convert: false } })
            expect(portableTemplate(restored, noOptions)).toMatchObject({ content: expected, blocked: [] })
            expect(middleware(draft).options).toBe(value)
        })

        it.each([null, [], '', false, 0, { token: 'PRIVATE_TOKEN' }])(
            'requires a policy for non-empty or malformed options (%p) without exposing values',
            (value) => {
                const draft = portableDraft(content('AnyTools', {}))
                // Simulate malformed options read from persisted JSON rather than a typed authoring request.
                Object.assign(middleware(draft), { options: value })
                const projected = portableTemplate(draft, noOptions)
                expect(projected.blocked).toEqual([expect.stringContaining('migration policy')])
                expect(projected.content.runtime.middleware).toEqual([])
                expect(JSON.stringify(projected)).not.toContain('PRIVATE_TOKEN')
                expect(() => restoreTemplateMiddleware(draft, noOptions)).toThrow('migration policy')
                expect(() => restoreTemplateMiddleware(draft, noOptions)).not.toThrow('PRIVATE_TOKEN')
            }
        )

        it('does not silently discard non-empty local configuration during an upgrade', () => {
            const current = portableDraft(content('AnyTools', { accountId: 'PRIVATE_ACCOUNT' }))
            expect(() =>
                mergeTemplateUpgrade(
                    current,
                    content('AnyTools', {}),
                    {
                        revision: 'r',
                        sourceHash: 's',
                        choices: { runtime: 'replace' }
                    },
                    noOptions
                )
            ).toThrow('migration policy')
            expect(middleware(current).options).toEqual({ accountId: 'PRIVATE_ACCOUNT' })
        })

        it('still refuses empty options when the provider is unavailable', () => {
            const draft = portableDraft(content('Missing', {}))
            expect(portableTemplate(draft, () => undefined).blocked).toEqual([expect.stringContaining('unavailable')])
            expect(() => restoreTemplateMiddleware(draft, () => undefined)).toThrow('unavailable')
        })
    })

    it.each(['SandboxFile', 'SkillEngineering', 'SkillFeedback', 'ConnectorMiddleware'])(
        'decodes legacy %s publications without consulting the registry',
        (provider) => {
            const value = content()
            const legacy =
                provider === 'ConnectorMiddleware'
                    ? { key: 'tools', provider, required: true, connectorProvider: 'mail' }
                    : { key: 'tools', provider, required: true, tools: { convert: false } }
            const stored = portableTemplateSchema.parse({
                ...value,
                runtime: { ...value.runtime, middleware: [legacy] }
            })
            expect(middleware(portableDraft(stored)).options).toEqual(
                provider === 'ConnectorMiddleware' ? { provider: 'mail' } : {}
            )
            expect(middleware(portableDraft(stored)).tools).toEqual(
                provider === 'ConnectorMiddleware' ? {} : { convert: false }
            )
        }
    )

    it('lets the connector provider retain only compatible local bindings on upgrade', () => {
        const current = portableDraft(content('ConnectorMiddleware', { provider: 'mail' }))
        middleware(current).options.connectorId = 'local-account'
        const upgrade = (provider: string, settings: MiddlewareTemplateOptions) =>
            mergeTemplateUpgrade(
                current,
                content(provider, settings),
                { revision: 'r', sourceHash: 's', choices: { runtime: 'replace' } },
                resolve
            )
        expect(middleware(upgrade('ConnectorMiddleware', { provider: 'mail' })).options).toEqual({
            provider: 'mail',
            connectorId: 'local-account'
        })
        expect(middleware(upgrade('ConnectorMiddleware', { provider: 'other' })).options).toEqual({
            provider: 'other',
            exposeTools: false,
            allowedEffects: []
        })
        middleware(current).options.allowedEffects = ['read']
        const replacement = upgrade('ConnectorMiddleware', {
            provider: 'mail',
            allowedEffects: ['read', 'external_send']
        })
        expect(middleware(replacement).options).toEqual({
            provider: 'mail',
            connectorId: 'local-account',
            allowedEffects: ['read']
        })
        expect(middleware(upgrade('Example', { precision: 4 })).options).toEqual({ precision: 4 })
        expect(JSON.stringify(portableTemplate(current, resolve).content)).not.toContain('local-account')
    })

    it('keeps dependency-generated nodes in their owning instance without exporting their IDs', () => {
        const current = portableDraft(content('skillsMiddleware', { skills: ['LOCAL_SKILL'] }))
        current.template.dependencies = { skills: [{ pluginName: '@test/skill', componentKey: 'conversion' }] }
        expect(portableTemplate(current, resolve).blocked).toEqual([])
        expect(portableTemplate(current, resolve).content.runtime.middleware).toEqual([])
        const incoming = content()
        incoming.runtime.middleware[0].key = 'new-tools'
        incoming.runtime.connections[0].to = 'new-tools'
        const next = mergeTemplateUpgrade(
            current,
            incoming,
            {
                revision: 'r',
                sourceHash: 's',
                choices: { runtime: 'replace' }
            },
            resolve
        )
        expect(middleware(next).options).toEqual({ skills: ['LOCAL_SKILL'] })
        expect(next.connections.some((edge) => edge.to === 'tools')).toBe(true)
        current.template.dependencies = {}
        expect(portableTemplate(current, resolve).blocked).toHaveLength(1)
    })
})

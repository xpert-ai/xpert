jest.mock('@xpert-ai/contracts', () => {
    const actual = jest.requireActual('@xpert-ai/contracts')
    return {
        ...actual,
        isMiddlewareToolEnabled: (config?: { enabled?: boolean } | boolean) => {
            if (typeof config === 'boolean') {
                return config
            }
            return config?.enabled !== false
        }
    }
})

import { WorkspaceFilesRuntimeCapability, type IAgentMiddlewareContext } from '@xpert-ai/plugin-sdk'
import { useMiddlewareRuntimeFixture } from './middleware-runtime/middleware-runtime.test-fixture'
import { IWFNMiddleware, IXpertAgent, TXpertGraph, TXpertTeamNode, WorkflowNodeTypeEnum } from '@xpert-ai/contracts'
import { createAgentMiddlewareEntries, getAgentMiddlewares, getRuntimeEnabledMiddlewareNodes } from './middleware'
import { SKILLS_MIDDLEWARE_NAME } from '../../skill-package/types'

describe('getAgentMiddlewares', () => {
    it('loads every enabled middleware and its tools with or without a project, including older workflow definitions', async () => {
        const nodes = ['Dashboard', 'DashboardSkills', 'Ask'].map((provider) => ({
            key: provider,
            type: 'workflow',
            position: { x: 0, y: 0 },
            entity: {
                id: provider,
                key: provider,
                type: WorkflowNodeTypeEnum.MIDDLEWARE,
                provider,
                requiresProject: provider !== 'Ask',
                tools: { [provider]: { enabled: true, requiresProject: true } }
            }
        })) as TXpertTeamNode[]
        const registry = {
            getSource: () => ({ kind: 'builtin' }),
            get: (name: string) => ({ createMiddleware: () => ({ name, tools: [{ name }] }) })
        }
        const build = (projectId?: string) =>
            createAgentMiddlewareEntries(nodes, registry as never, { projectId } as never)
        for (const projectId of [undefined, 'project']) {
            const entries = await build(projectId)
            expect(entries.map(({ middleware }) => middleware.name)).toEqual(['Dashboard', 'DashboardSkills', 'Ask'])
            expect(entries.flatMap(({ middleware }) => middleware.tools.map((tool) => tool.name))).toEqual([
                'Dashboard',
                'DashboardSkills',
                'Ask'
            ])
        }
    })

    it('filters middleware tools by xpert config and user preference for the matching node', async () => {
        const middlewareIcon = {
            type: 'svg',
            value: '<svg viewBox="0 0 24 24" data-icon="middleware"></svg>'
        }
        const toolIcon = {
            type: 'svg',
            value: '<svg viewBox="0 0 24 24" data-icon="tool"></svg>'
        }
        const runtime = {
            createModelClient: jest.fn(),
            wrapWorkflowNodeExecution: jest.fn()
        }
        const createMiddleware = jest.fn(async () => ({
            name: 'provider-a',
            tools: [{ name: 'shared', metadata: { toolIcon } }, { name: 'xpertOff' }, { name: 'userOff' }]
        }))
        const registry = {
            getSource: () => ({ kind: 'builtin' }),
            get: jest.fn(() => ({
                meta: {
                    name: 'provider-a',
                    icon: middlewareIcon
                },
                createMiddleware
            }))
        }

        const graph = {
            nodes: [
                {
                    key: 'middleware-1',
                    type: 'workflow',
                    entity: {
                        type: WorkflowNodeTypeEnum.MIDDLEWARE,
                        provider: 'provider-a',
                        tools: {
                            xpertOff: false
                        }
                    }
                },
                {
                    key: 'middleware-2',
                    type: 'workflow',
                    entity: {
                        type: WorkflowNodeTypeEnum.MIDDLEWARE,
                        provider: 'provider-a',
                        tools: {}
                    }
                }
            ],
            connections: [
                {
                    type: 'workflow',
                    from: 'agent-1',
                    to: 'middleware-1'
                },
                {
                    type: 'workflow',
                    from: 'agent-1',
                    to: 'middleware-2'
                }
            ]
        } as any

        const middlewares = await getAgentMiddlewares(
            graph,
            {
                key: 'agent-1',
                options: {}
            } as any,
            registry as any,
            {
                xpertFeatures: {
                    sandbox: {
                        enabled: true
                    }
                },
                runtime
            } as any,
            {
                toolPreferences: {
                    version: 1,
                    middlewares: {
                        'middleware-1': {
                            provider: 'provider-a',
                            disabledTools: ['userOff']
                        }
                    }
                }
            }
        )

        expect(middlewares).toHaveLength(2)
        expect(createMiddleware).toHaveBeenNthCalledWith(
            1,
            {},
            expect.objectContaining({
                xpertFeatures: {
                    sandbox: {
                        enabled: true
                    }
                },
                runtime
            })
        )
        expect(middlewares[0].tools.map((tool) => tool.name)).toEqual(['shared'])
        expect(middlewares[1].tools.map((tool) => tool.name)).toEqual(['shared', 'xpertOff', 'userOff'])
        expect(middlewares[0].tools[0].metadata).toEqual({
            toolIcon,
            middlewareIcon
        })
        expect(middlewares[1].tools[1].metadata).toEqual({ middlewareIcon })
    })

    it('filters middleware nodes by runtime plugin allow-list', async () => {
        const createMiddleware = jest.fn(async (_options, context) => ({
            name: context.node.provider,
            tools: []
        }))
        const registry = {
            getSource: () => ({ kind: 'builtin' }),
            get: jest.fn((provider: string) => ({
                createMiddleware
            }))
        }
        const graph = {
            nodes: [
                {
                    key: 'middleware-1',
                    type: 'workflow',
                    entity: {
                        type: WorkflowNodeTypeEnum.MIDDLEWARE,
                        provider: 'provider-a'
                    }
                },
                {
                    key: 'middleware-2',
                    type: 'workflow',
                    entity: {
                        type: WorkflowNodeTypeEnum.MIDDLEWARE,
                        provider: 'provider-b'
                    }
                }
            ],
            connections: [
                { type: 'workflow', from: 'agent-1', to: 'middleware-1' },
                { type: 'workflow', from: 'agent-1', to: 'middleware-2' }
            ]
        } as any

        const middlewares = await getAgentMiddlewares(
            graph,
            { key: 'agent-1', options: {} } as any,
            registry as any,
            { runtime: {}, organizationId: 'test-organization' } as any,
            {
                runtimeCapabilities: {
                    mode: 'allowlist',
                    skills: { ids: [] },
                    plugins: { nodeKeys: ['middleware-2'] },
                    subAgents: { nodeKeys: [] }
                }
            }
        )

        expect(middlewares.map((middleware) => middleware.name)).toEqual(['provider-b'])
        expect(registry.get).toHaveBeenCalledTimes(1)
        expect(registry.get).toHaveBeenCalledWith('provider-b', 'test-organization')
    })

    it('keeps required middleware nodes even when omitted from runtime plugin allow-list', async () => {
        const createMiddleware = jest.fn(async (_options, context) => ({
            name: context.node.provider,
            tools: []
        }))
        const registry = {
            getSource: () => ({ kind: 'builtin' }),
            get: jest.fn((provider: string) => ({
                createMiddleware
            }))
        }
        const graph = {
            nodes: [
                {
                    key: 'middleware-1',
                    type: 'workflow',
                    entity: {
                        type: WorkflowNodeTypeEnum.MIDDLEWARE,
                        provider: 'provider-a',
                        required: true
                    }
                },
                {
                    key: 'middleware-2',
                    type: 'workflow',
                    entity: {
                        type: WorkflowNodeTypeEnum.MIDDLEWARE,
                        provider: 'provider-b'
                    }
                }
            ],
            connections: [
                { type: 'workflow', from: 'agent-1', to: 'middleware-1' },
                { type: 'workflow', from: 'agent-1', to: 'middleware-2' }
            ]
        } as any

        const middlewares = await getAgentMiddlewares(
            graph,
            { key: 'agent-1', options: {} } as any,
            registry as any,
            { runtime: {} } as any,
            {
                runtimeCapabilities: {
                    mode: 'allowlist',
                    skills: { ids: [] },
                    plugins: { nodeKeys: [] },
                    subAgents: { nodeKeys: [] }
                }
            }
        )

        expect(middlewares.map((middleware) => middleware.name)).toEqual(['provider-a'])
        expect(registry.get).toHaveBeenCalledTimes(1)
        expect(registry.get).toHaveBeenCalledWith('provider-a', undefined)
    })

    it('implicitly keeps SkillsMiddleware when runtime skills are selected', async () => {
        const createMiddleware = jest.fn(async (_options, context) => ({
            name: context.node.provider,
            tools: []
        }))
        const registry = {
            getSource: () => ({ kind: 'builtin' }),
            get: jest.fn((provider: string) => ({
                createMiddleware
            }))
        }
        const graph = {
            nodes: [
                {
                    key: 'middleware-1',
                    type: 'workflow',
                    entity: {
                        type: WorkflowNodeTypeEnum.MIDDLEWARE,
                        provider: 'provider-a'
                    }
                },
                {
                    key: 'skills-middleware',
                    type: 'workflow',
                    entity: {
                        type: WorkflowNodeTypeEnum.MIDDLEWARE,
                        provider: SKILLS_MIDDLEWARE_NAME
                    }
                }
            ],
            connections: [
                { type: 'workflow', from: 'agent-1', to: 'middleware-1' },
                { type: 'workflow', from: 'agent-1', to: 'skills-middleware' }
            ]
        } as any

        const middlewares = await getAgentMiddlewares(
            graph,
            { key: 'agent-1', options: {} } as any,
            registry as any,
            { runtime: {} } as any,
            {
                runtimeCapabilities: {
                    mode: 'allowlist',
                    skills: { workspaceId: 'workspace-1', ids: ['skill-1'] },
                    plugins: { nodeKeys: [] },
                    subAgents: { nodeKeys: [] }
                }
            }
        )

        expect(middlewares.map((middleware) => middleware.name)).toEqual([SKILLS_MIDDLEWARE_NAME])
        expect(registry.get).toHaveBeenCalledTimes(1)
        expect(registry.get).toHaveBeenCalledWith(SKILLS_MIDDLEWARE_NAME, undefined)
    })

    it('throws a clear runtime error when one node connects to multiple skills middleware nodes', () => {
        const graph = {
            nodes: [
                {
                    key: 'skills-middleware-1',
                    type: 'workflow',
                    position: { x: 0, y: 0 },
                    entity: {
                        key: 'skills-middleware-1',
                        type: WorkflowNodeTypeEnum.MIDDLEWARE,
                        provider: SKILLS_MIDDLEWARE_NAME,
                        required: true
                    } as IWFNMiddleware
                } as TXpertTeamNode<'workflow'>,
                {
                    key: 'skills-middleware-2',
                    type: 'workflow',
                    position: { x: 100, y: 0 },
                    entity: {
                        key: 'skills-middleware-2',
                        type: WorkflowNodeTypeEnum.MIDDLEWARE,
                        provider: SKILLS_MIDDLEWARE_NAME,
                        required: true
                    } as IWFNMiddleware
                } as TXpertTeamNode<'workflow'>
            ],
            connections: [
                { key: 'agent-1/skills-middleware-1', type: 'workflow', from: 'agent-1', to: 'skills-middleware-1' },
                { key: 'agent-1/skills-middleware-2', type: 'workflow', from: 'agent-1', to: 'skills-middleware-2' }
            ]
        } as TXpertGraph

        expect(() => getRuntimeEnabledMiddlewareNodes(graph, { key: 'agent-1', options: {} } as IXpertAgent)).toThrow(
            'Node "agent-1" can connect to only one Skills Middleware node'
        )
    })
})

describe('explicit Agent middleware runtime', () => {
    const fixture = useMiddlewareRuntimeFixture()

    it('passes the scoped files explicitly and leaves shared tools and hooks untouched', async () => {
        const invoke = jest.fn()
        const func = jest.fn()
        const beforeModel = jest.fn()
        const tool = { name: 'shared', invoke, func }
        const nodes = [
            {
                key: 'example',
                type: 'workflow',
                position: { x: 0, y: 0 },
                entity: {
                    id: 'example',
                    key: 'example',
                    type: WorkflowNodeTypeEnum.MIDDLEWARE,
                    provider: 'example'
                } as IWFNMiddleware
            }
        ] as TXpertTeamNode[]
        const registry = {
            getSource: () => ({ kind: 'builtin' }),
            get: () => ({
                createMiddleware: async (_options: unknown, context: IAgentMiddlewareContext) => {
                    await Promise.resolve()
                    const files = context.runtime.capabilities!.require(WorkspaceFilesRuntimeCapability)
                    expect(files.scope?.userId).toBe(context.userId)
                    return { name: 'example', tools: [tool], beforeModel }
                }
            })
        }
        const build = (userId: string) => {
            const runtime = fixture().service.createScopedApi({
                tenantId: 'tenant',
                organizationId: 'org',
                userId,
                xpertId: 'assistant',
                catalog: 'xperts',
                scopeId: 'assistant'
            })
            return createAgentMiddlewareEntries(
                nodes,
                registry as never,
                { userId, runtime } as IAgentMiddlewareContext
            )
        }
        for (const [{ middleware }] of await Promise.all([build('alice'), build('bob')])) {
            expect(middleware.tools?.[0]).toBe(tool)
            expect(middleware.beforeModel).toBe(beforeModel)
        }
        expect(tool.invoke).toBe(invoke)
        expect(tool.func).toBe(func)
    })
})

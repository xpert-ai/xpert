import { Test } from '@nestjs/testing'
import { WorkflowNodeTypeEnum } from '@xpert-ai/contracts'
import { AgentMiddlewareRegistry, type IAgentMiddlewareContext } from '@xpert-ai/plugin-sdk'
import { builtinIcon } from '../shared/icons/builtin-icons'
import {
    ConnectorMiddleware,
    CONNECTOR_MIDDLEWARE_NAME,
    connectorRuntimeMiddlewareProvider
} from './connector.middleware'
import { connectorTemplatePolicy } from './connector-template-policy'

const context: IAgentMiddlewareContext = {
    tenantId: 'tenant',
    organizationId: 'org-1',
    userId: 'user',
    node: { id: 'node', key: 'node', type: WorkflowNodeTypeEnum.MIDDLEWARE, provider: CONNECTOR_MIDDLEWARE_NAME },
    tools: new Map(),
    runtime: { createModelClient: jest.fn(), wrapWorkflowNodeExecution: jest.fn() }
}

async function fixture() {
    const createMiddleware = jest.fn(() => ({ name: 'ConnectorRuntime:lark', tools: [] }))
    const get = jest.fn(() => ({ createMiddleware }))
    const module = await Test.createTestingModule({
        providers: [ConnectorMiddleware, { provide: AgentMiddlewareRegistry, useValue: { get } }]
    }).compile()
    return { strategy: module.get(ConnectorMiddleware), get, createMiddleware }
}

describe('ConnectorMiddleware', () => {
    it('exposes a generic connector config schema with backward-compatible defaults', async () => {
        const { strategy } = await fixture()
        expect(strategy.meta.name).toBe(CONNECTOR_MIDDLEWARE_NAME)
        expect(strategy.meta.label.zh_Hans).toBe('连接器')
        expect(strategy.meta.icon).toEqual({ type: 'svg', value: builtinIcon('apps') })
        const schema = strategy.meta.configSchema
        expect(schema).toMatchObject({
            properties: {
                provider: { 'x-ui': { selectUrl: '/api/connector/provider-options' } },
                exposeTools: { type: 'boolean', default: true },
                allowedEffects: {
                    type: 'array',
                    items: { enum: ['read', 'write', 'external_send'] },
                    default: ['read', 'write', 'external_send']
                }
            }
        })
        expect(schema).not.toHaveProperty('properties.connectorId')
        expect(schema).not.toHaveProperty('properties.provider.enum')
        expect(schema).not.toHaveProperty('properties.provider.x-ui.enumLabels')
    })

    it.each([undefined, true])('delegates when exposeTools is %s and retains legacy pins', async (exposeTools) => {
        const { strategy, get, createMiddleware } = await fixture()
        const options = { provider: 'lark', ...(exposeTools ? { connectorId: 'connector-1' } : {}) }
        const middleware = await strategy.createMiddleware({ ...options, exposeTools }, context)
        expect(get).toHaveBeenCalledWith(connectorRuntimeMiddlewareProvider('lark'), 'org-1')
        expect(createMiddleware).toHaveBeenCalledWith(options, context)
        expect(middleware).toEqual({ name: CONNECTOR_MIDDLEWARE_NAME, tools: [] })
    })

    it('never creates chat tools for an unconfigured or programmatic-only connector', async () => {
        const { strategy, get } = await fixture()
        expect(await strategy.createMiddleware({}, context)).toEqual({ name: CONNECTOR_MIDDLEWARE_NAME })
        const middleware = await strategy.createMiddleware(
            { provider: 'mail', exposeTools: false, allowedEffects: ['read'] },
            context
        )
        expect(middleware).toEqual({ name: CONNECTOR_MIDDLEWARE_NAME })
        expect(get).not.toHaveBeenCalled()
    })

    it('keeps tool preview loadable when the provider runtime plugin is missing', async () => {
        const { strategy, get } = await fixture()
        get.mockImplementation(() => {
            throw new Error('Missing runtime')
        })
        const middleware = await strategy.createMiddleware({ provider: 'lark' }, context)
        expect(middleware.name).toBe(CONNECTOR_MIDDLEWARE_NAME)
        expect(middleware.tools).toBeUndefined()
        const before = middleware.beforeAgent
        if (typeof before !== 'function') throw new Error('Expected beforeAgent')
        expect(() => Reflect.apply(before, middleware, [{}, {}])).toThrow(
            "Connector runtime 'ConnectorRuntime:lark' is not registered"
        )
    })
})

describe('connector template policy', () => {
    it.each([
        { provider: 'mail' },
        { provider: 'mail', exposeTools: false, allowedEffects: ['read'] },
        { provider: 'mail', exposeTools: true, allowedEffects: [] }
    ])('round-trips programmatic grants without exporting local pins: %j', (options) => {
        if (connectorTemplatePolicy.kind !== 'options') throw new Error('Expected connector options policy')
        const previous = { ...options, connectorId: 'local' }
        expect(connectorTemplatePolicy.exportOptions(previous)).toStrictEqual(options)
        expect(connectorTemplatePolicy.importOptions(options, previous)).toStrictEqual(previous)
        expect(connectorTemplatePolicy.importOptions(options, { ...previous, provider: 'other' })).toStrictEqual(
            options
        )
    })

    it('intersects template and local permissions even without a pin', () => {
        if (connectorTemplatePolicy.kind !== 'options') throw new Error('Expected connector options policy')
        const imported = { provider: 'mail', allowedEffects: ['read', 'external_send'], exposeTools: true }
        const previous = { provider: 'mail', allowedEffects: ['read', 'write'], exposeTools: false }
        expect(connectorTemplatePolicy.importOptions(imported, previous)).toEqual({
            provider: 'mail',
            allowedEffects: ['read'],
            exposeTools: false
        })
        expect(connectorTemplatePolicy.importOptions(imported)).toEqual(imported)
    })

    it('omits undefined keys and rejects invalid effects on import', () => {
        if (connectorTemplatePolicy.kind !== 'options') throw new Error('Expected connector options policy')
        const options = { provider: 'mail', exposeTools: undefined, allowedEffects: undefined }
        expect(connectorTemplatePolicy.exportOptions(options)).toStrictEqual({ provider: 'mail' })
        expect(connectorTemplatePolicy.importOptions(options)).toStrictEqual({ provider: 'mail' })
        const { importOptions } = connectorTemplatePolicy
        expect(() => importOptions({ provider: 'mail', allowedEffects: ['unknown'] })).toThrow()
    })
})

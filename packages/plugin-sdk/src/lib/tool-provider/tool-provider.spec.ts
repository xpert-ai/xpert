import { agentToolSchema } from './agent-tool'
import { DefaultRuntimeCapabilityRegistry } from '../core/runtime-capability'
import type { XpertBusinessToolContext } from './types'
import { z } from 'zod/v3'
import { DiscoveryModule, Reflector } from '@nestjs/core'
import { Test } from '@nestjs/testing'
import { DecoratedAgentMiddlewareStrategy, DecoratedToolsetStrategy } from './adapters'
import { XpertTool, XpertToolProvider } from './decorators'
import { describeXpertToolProvider } from './descriptor'
import { parseDecoratedToolResult } from './tool-result'
import { prepareToolResult } from './prepared-result'
import { XpertToolProviderRegistry } from './registry'
import { XpertToolProviderCoordinator } from './coordinator'
import { AgentMiddlewareRegistry } from '../agent/middleware/strategy.registry'
import { ToolsetRegistry } from '../toolset/strategy.registry'
import { StrategyBus } from '../core/strategy-bus'
import type { IAgentMiddlewareContext } from '../agent/middleware/strategy.interface'
import type { AgentMiddlewareTemplatePolicy } from '../agent/middleware/template'
import type { ToolExecutionContext } from '../toolset/tool-execution-context'

const templateOptions = z.object({ mode: z.enum(['read', 'write']) }).strict()
const exampleTemplatePolicy: AgentMiddlewareTemplatePolicy = {
  kind: 'options',
  exportOptions: (value) => templateOptions.parse(value),
  importOptions: (value) => templateOptions.parse(value)
}
const inputSchema = z.object({ value: z.string() }).strict()
const outputSchema = z.object({ value: z.string(), surface: z.enum(['middleware', 'mcp']) }).strict()
const mcp = {
  behavior: { risk: 'read', sideEffect: 'none', idempotency: 'safe' } as const,
  requiredContext: ['tenant', 'organization', 'principal', 'execution'] as const,
  visibility: ['model'] as const
}
const dashboardApp = {
  key: 'decorated_dashboard',
  entry: 'dist/mcp-apps/dashboard/index.html',
  title: 'Decorated dashboard',
  description: 'Interactive result for the decorated test Tool.',
  csp: { connectDomains: [], resourceDomains: [] }
}

@XpertToolProvider({
  provider: 'decorated_test',
  componentKey: 'decorated-test',
  name: 'Decorated test',
  apps: [dashboardApp],
  defaultMiddleware: 'default_group',
  middlewares: [
    { provider: 'default_group', meta: middlewareMeta('default_group'), template: exampleTemplatePolicy },
    { provider: 'alternate_group', meta: middlewareMeta('alternate_group') }
  ]
})
class DecoratedTestProvider {
  readonly contexts: Array<{ surface: string; tenantId: string; organizationId?: string | null; principalId: string }> =
    []

  @XpertTool({
    name: 'default_tool',
    description: 'Default grouped Tool.',
    inputSchema,
    outputSchema,
    middleware: true,
    app: { resourceKey: dashboardApp.key, visibility: ['model', 'app'], approval: 'none' },
    mcp: {
      ...mcp,
      defaultApprovalMode: 'allow',
      visibility: ['model', 'app'],
      app: { resourceKey: dashboardApp.key }
    }
  })
  executeDefault(input: { value: string }, context: Parameters<DecoratedTestProvider['record']>[1]) {
    return this.record(input, context)
  }

  @XpertTool({
    name: 'alternate_tool',
    description: 'Alternate grouped Tool.',
    inputSchema,
    outputSchema,
    middleware: 'alternate_group',
    mcp
  })
  executeAlternate(input: { value: string }, context: Parameters<DecoratedTestProvider['record']>[1]) {
    return this.record(input, context)
  }

  private record(
    input: { value: string },
    context: {
      surface: 'middleware' | 'mcp'
      tenantId: string
      organizationId?: string | null
      principal: { id: string }
    }
  ) {
    this.contexts.push({
      surface: context.surface,
      tenantId: context.tenantId,
      organizationId: context.organizationId,
      principalId: context.principal.id
    })
    return { value: input.value, surface: context.surface }
  }
}

describe('decorated business Tool adapters', () => {
  it('registers template metadata separately from generated runtime adapters', async () => {
    const module = await Test.createTestingModule({
      imports: [DiscoveryModule],
      providers: [
        DecoratedTestProvider,
        StrategyBus,
        AgentMiddlewareRegistry,
        ToolsetRegistry,
        XpertToolProviderRegistry,
        XpertToolProviderCoordinator
      ]
    }).compile()
    try {
      await module.init()
      const registry = module.get(AgentMiddlewareRegistry)
      const definition = registry.findDefinition('default_group')
      expect(definition?.template).toBe(exampleTemplatePolicy)
      expect(registry.findDefinition('alternate_group')?.template).toBeUndefined()
      expect(registry.get('default_group')).not.toHaveProperty('template')
      const policy = definition?.template
      if (policy?.kind !== 'options') throw new Error('Expected options policy')
      expect(policy.exportOptions({ mode: 'read' })).toEqual({ mode: 'read' })
      expect(() => policy.importOptions({ token: 'private' })).toThrow()
    } finally {
      await module.close()
    }
  })
  it('delegates configuration validation to the provider and awaits asynchronous rejection', async () => {
    class ValidatingProvider extends DecoratedTestProvider {
      readonly validateConfig = jest.fn(async (values: unknown) => {
        await Promise.resolve()
        z.object({ host: z.string().min(1) }).parse(values)
      })
    }
    const provider = new ValidatingProvider()
    const strategy = new DecoratedToolsetStrategy(provider)
    await expect(strategy.validateConfig({ host: '' })).rejects.toThrow()
    await expect(strategy.validateConfig({ host: 'localhost' })).resolves.toBeUndefined()
    expect(provider.validateConfig).toHaveBeenLastCalledWith({ host: 'localhost' })
  })

  it('keeps configuration validation optional for existing providers', async () => {
    await expect(new DecoratedToolsetStrategy(new DecoratedTestProvider()).validateConfig({})).resolves.toBeUndefined()
  })

  it('propagates the declared default policy without changing behavior metadata', async () => {
    const tools = (
      await new DecoratedToolsetStrategy(new DecoratedTestProvider(), 'test', '1').create({ name: 'Test' })
    ).getMcpCapabilityDefinitions().tools
    expect(tools.find((item) => item.name === 'default_tool')).toMatchObject({
      defaultApprovalMode: 'allow',
      behavior: mcp.behavior
    })
    expect(tools.find((item) => item.name === 'alternate_tool')).not.toHaveProperty('defaultApprovalMode')
  })

  it('binds class and method metadata into multiple Middleware groups', async () => {
    const provider = new DecoratedTestProvider()
    const descriptor = describeXpertToolProvider(provider)
    expect(descriptor.tools.map(({ options }) => options.name).sort()).toEqual(['alternate_tool', 'default_tool'])

    const defaultStrategy = new DecoratedAgentMiddlewareStrategy(provider, descriptor, 'default_group')
    const alternateStrategy = new DecoratedAgentMiddlewareStrategy(provider, descriptor, 'alternate_group')
    const defaultMiddleware = await defaultStrategy.createMiddleware(
      {},
      middlewareContext('tenant-a', 'org-a', 'user-a')
    )
    const alternateMiddleware = await alternateStrategy.createMiddleware(
      {},
      middlewareContext('tenant-b', 'org-b', 'user-b')
    )

    expect(defaultStrategy.getToolNames()).toEqual(['default_tool'])
    expect(alternateStrategy.getToolNames()).toEqual(['alternate_tool'])
    expect(defaultMiddleware.tools?.map((tool) => Reflect.get(tool, 'name'))).toEqual(['default_tool'])
    expect(defaultMiddleware.apps).toEqual({
      definitions: [dashboardApp],
      tools: {
        default_tool: { resourceKey: dashboardApp.key, visibility: ['model', 'app'], approval: 'none' }
      }
    })
    expect(alternateMiddleware.apps?.tools).toEqual({})
    expect(alternateMiddleware.tools?.map((tool) => Reflect.get(tool, 'name'))).toEqual(['alternate_tool'])
    await defaultMiddleware.tools?.[0]?.invoke({ value: 'agent' })
    expect(provider.contexts.at(-1)).toEqual({
      surface: 'middleware',
      tenantId: 'tenant-a',
      organizationId: 'org-a',
      principalId: 'user-a'
    })
  })

  it('creates MCP definitions with call-time context and structured DTO output', async () => {
    const provider = new DecoratedTestProvider()
    const toolset = await new DecoratedToolsetStrategy(provider, 'plugin-test', '1.0.0').create({
      name: 'Decorated'
    })
    const definition = toolset.getMcpCapabilityDefinitions()?.tools?.find(({ name }) => name === 'default_tool')
    const result = await definition?.execute(
      { value: 'mcp-value' },
      mcpContext('tenant-runtime', 'org-runtime', 'principal-runtime')
    )

    expect(result?.structuredContent).toEqual({ value: 'mcp-value', surface: 'mcp' })
    expect(result?.content).toEqual([{ type: 'text', text: JSON.stringify(result.structuredContent) }])
    expect(definition?.app).toEqual({ resourceKey: dashboardApp.key })
    expect(definition?.visibility).toEqual(['model', 'app'])
    expect(toolset.getMcpCapabilityDefinitions()?.apps).toEqual([dashboardApp])
    expect(provider.contexts).toEqual([
      {
        surface: 'mcp',
        tenantId: 'tenant-runtime',
        organizationId: 'org-runtime',
        principalId: 'principal-runtime'
      }
    ])
    expect(await toolset.initTools()).toEqual([])
  })

  it('rejects unknown input fields and invalid business output', async () => {
    const provider = new DecoratedTestProvider()
    const toolset = await new DecoratedToolsetStrategy(provider).create({ name: 'Decorated' })
    const definition = toolset.getMcpCapabilityDefinitions()?.tools?.[0]

    await expect(
      definition?.execute(
        { value: 'valid', organizationId: 'model-controlled' },
        mcpContext('tenant', 'org', 'principal')
      )
    ).rejects.toThrow()

    @XpertToolProvider({ provider: 'invalid_runtime', componentKey: 'invalid-runtime', name: 'Invalid runtime' })
    class InvalidRuntimeProvider {
      @XpertTool({
        name: 'invalid_runtime_tool',
        description: 'Returns a DTO that violates its schema.',
        inputSchema,
        outputSchema,
        middleware: false,
        mcp
      })
      execute() {
        return { value: 42 }
      }
    }
    const invalidToolset = await new DecoratedToolsetStrategy(new InvalidRuntimeProvider()).create({
      name: 'Invalid runtime'
    })
    const invalidDefinition = invalidToolset.getMcpCapabilityDefinitions()?.tools?.[0]
    await expect(
      invalidDefinition?.execute({ value: 'valid' }, mcpContext('tenant', 'org', 'principal'))
    ).rejects.toThrow()
  })

  it('rejects non-strict MCP output schemas', () => {
    @XpertToolProvider({ provider: 'invalid_output', componentKey: 'invalid-output', name: 'Invalid' })
    class InvalidOutputProvider {
      @XpertTool({
        name: 'invalid_tool',
        description: 'Invalid output schema.',
        inputSchema,
        outputSchema: z.object({ value: z.string() }).passthrough(),
        middleware: false,
        mcp
      })
      execute() {
        return { value: 'ok' }
      }
    }

    expect(() => describeXpertToolProvider(new InvalidOutputProvider())).toThrow(/output schema must be a strict/)
  })

  it('rejects missing App declarations and bindings without app visibility', () => {
    @XpertToolProvider({ provider: 'missing_app', componentKey: 'missing-app', name: 'Missing App' })
    class MissingAppProvider {
      @XpertTool({
        name: 'missing_app_tool',
        description: 'References an App that is not declared by the Provider.',
        inputSchema,
        outputSchema,
        middleware: false,
        mcp: { ...mcp, visibility: ['model', 'app'], app: { resourceKey: 'not_declared' } }
      })
      execute(input: { value: string }) {
        return { value: input.value, surface: 'mcp' as const }
      }
    }

    @XpertToolProvider({
      provider: 'hidden_app',
      componentKey: 'hidden-app',
      name: 'Hidden App',
      apps: [dashboardApp]
    })
    class HiddenAppProvider {
      @XpertTool({
        name: 'hidden_app_tool',
        description: 'Incorrectly omits app visibility.',
        inputSchema,
        outputSchema,
        middleware: false,
        mcp: { ...mcp, app: { resourceKey: dashboardApp.key } }
      })
      execute(input: { value: string }) {
        return { value: input.value, surface: 'mcp' as const }
      }
    }

    expect(() => describeXpertToolProvider(new MissingAppProvider())).toThrow(/undeclared App 'not_declared'/)
    expect(() => describeXpertToolProvider(new HiddenAppProvider())).toThrow(/must include app visibility/)
  })

  it('rejects component and Tool claims that conflict in the same runtime scope', () => {
    const registry = new XpertToolProviderRegistry({ getProviders: () => [] } as never, new Reflector())
    registry.upsert(new DecoratedTestProvider())

    @XpertToolProvider({ provider: 'component_conflict', componentKey: 'decorated-test', name: 'Conflict' })
    class ComponentConflictProvider {
      @XpertTool({
        name: 'unique_tool',
        description: 'Unique Tool with a conflicting component.',
        inputSchema,
        outputSchema,
        middleware: false,
        mcp
      })
      execute(input: { value: string }) {
        return { value: input.value, surface: 'mcp' as const }
      }
    }

    @XpertToolProvider({ provider: 'tool_conflict', componentKey: 'tool-conflict', name: 'Conflict' })
    class ToolConflictProvider {
      @XpertTool({
        name: 'default_tool',
        description: 'Conflicting Tool name.',
        inputSchema,
        outputSchema,
        middleware: false,
        mcp
      })
      execute(input: { value: string }) {
        return { value: input.value, surface: 'mcp' as const }
      }
    }

    expect(() => registry.upsert(new ComponentConflictProvider())).toThrow(/Component key 'decorated-test'/)
    expect(() => registry.upsert(new ToolConflictProvider())).toThrow(/Tool 'default_tool'/)
    expect(registry.list()).toEqual([expect.any(DecoratedTestProvider)])
  })
})

function middlewareMeta(name: string) {
  return {
    name,
    label: { en_US: name, zh_Hans: name },
    configSchema: { type: 'object' as const, properties: {}, required: [] }
  }
}

function middlewareContext(tenantId: string, organizationId: string, userId: string): IAgentMiddlewareContext {
  return {
    tenantId,
    organizationId,
    userId,
    node: {} as IAgentMiddlewareContext['node'],
    tools: new Map(),
    runtime: {
      createModelClient: jest.fn(),
      getModelProvider: jest.fn()
    } as unknown as IAgentMiddlewareContext['runtime']
  }
}

function mcpContext(tenantId: string, organizationId: string, principalId: string): ToolExecutionContext {
  return {
    source: 'mcp',
    tenantId,
    organizationId,
    principal: { type: 'user', id: principalId, userId: principalId },
    executionId: 'execution',
    requestId: 'request',
    host: {}
  }
}

@XpertToolProvider({
  provider: 'image_test',
  componentKey: 'image-test',
  name: 'Image test',
  defaultMiddleware: 'images',
  middlewares: [{ provider: 'images', meta: middlewareMeta('images') }]
})
class ImageTestProvider {
  invalid = false
  @XpertTool({
    name: 'read_image',
    description: 'Read a governed preview.',
    inputSchema: z.object({}).strict(),
    outputSchema: z.object({ drawingId: z.string() }).strict(),
    resultFormat: 'tool_result',
    middleware: true,
    mcp
  })
  read() {
    return {
      content: [{ type: 'image' as const, mimeType: 'image/png', data: 'aGVsbG8=' }],
      structuredContent: this.invalid ? { drawingId: 42 } : { drawingId: 'drawing-1' }
    }
  }
}

describe('decorated tool_result format', () => {
  it('keeps MCP image bytes out of the validated structured DTO', async () => {
    const provider = new ImageTestProvider()
    const toolset = await new DecoratedToolsetStrategy(provider, 'image-plugin', '1.0.0').create({ name: 'Images' })
    const definition = toolset.getMcpCapabilityDefinitions().tools[0]
    const result = await definition.execute({}, mcpContext('tenant', 'org', 'user'))
    expect(result).toEqual({
      content: [
        { type: 'image', mimeType: 'image/png', data: 'aGVsbG8=' },
        { type: 'text', text: '{"drawingId":"drawing-1"}' }
      ],
      structuredContent: { drawingId: 'drawing-1' }
    })
    provider.invalid = true
    await expect(definition.execute({}, mcpContext('tenant', 'org', 'user'))).rejects.toThrow()
  })
  it('delivers images to Agent vision and preserves a compact artifact', async () => {
    const provider = new ImageTestProvider()
    const strategy = new DecoratedAgentMiddlewareStrategy(provider, describeXpertToolProvider(provider), 'images')
    const middleware = await strategy.createMiddleware({}, middlewareContext('tenant', 'org', 'user'))
    const result = await middleware.tools[0].invoke({
      type: 'tool_call',
      id: 'image-call',
      name: 'read_image',
      args: {}
    })
    expect(result.content).toEqual(
      expect.arrayContaining([{ type: 'image_url', image_url: { url: 'data:image/png;base64,aGVsbG8=' } }])
    )
    expect(result.artifact.structuredContent).toEqual({ drawingId: 'drawing-1' })
  })
})

it('accepts strict object refinements and enforces them at invocation', async () => {
  @XpertToolProvider({ provider: 'refined_test', componentKey: 'refined-test', name: 'Refined' })
  class Refined {
    @XpertTool({
      name: 'refined_tool',
      description: 'Requires an ordered range.',
      inputSchema: z
        .object({ start: z.number(), end: z.number() })
        .strict()
        .refine((value) => value.start < value.end),
      outputSchema: z.object({ ok: z.boolean() }).strict(),
      middleware: false,
      mcp
    })
    run() {
      return { ok: true }
    }
  }
  const toolset = await new DecoratedToolsetStrategy(new Refined(), 'test', '1').create({ name: 'Refined' })
  const definition = toolset.getMcpCapabilityDefinitions().tools[0]
  await expect(definition.execute({ start: 2, end: 1 }, mcpContext('tenant', 'org', 'user'))).rejects.toThrow()
  expect(
    (await definition.execute({ start: 1, end: 2 }, mcpContext('tenant', 'org', 'user'))).structuredContent
  ).toEqual({ ok: true })
})

const recoveredOutput = z.union([
  z.object({ success: z.boolean(), label: z.string() }).strict(),
  z.object({ resultStatus: z.literal('unavailable'), success: z.boolean(), operationId: z.string() }).strict()
])
@XpertToolProvider({
  provider: 'recover_test',
  componentKey: 'recover-test',
  name: 'Recovery',
  defaultMiddleware: 'recovery',
  middlewares: [{ provider: 'recovery', meta: middlewareMeta('recovery') }]
})
class RecoveryProvider {
  commits = 0
  denied = false
  @XpertTool({
    name: 'recover_write',
    description: 'Write then prepare its result.',
    inputSchema: z.object({}).strict(),
    outputSchema: recoveredOutput,
    middleware: true,
    mcp
  })
  write() {
    if (this.denied) throw new Error('authorization_denied')
    this.commits++
    return prepareToolResult(
      () => ({ success: true, label: 42 }),
      () => ({ resultStatus: 'unavailable' as const, success: true, operationId: 'op' })
    )
  }
}
it('returns a schema-valid receipt on both surfaces without rerunning the completed write', async () => {
  const provider = new RecoveryProvider()
  const toolset = await new DecoratedToolsetStrategy(provider).create({ name: 'Recovery' })
  const definition = toolset.getMcpCapabilityDefinitions().tools[0]
  const result = await definition.execute({}, mcpContext('tenant', 'org', 'user'))
  expect(result.structuredContent).toEqual({ resultStatus: 'unavailable', success: true, operationId: 'op' })
  expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(result.structuredContent) }])
  expect(result.isError).not.toBe(true)
  expect(provider.commits).toBe(1)
  const strategy = new DecoratedAgentMiddlewareStrategy(provider, describeXpertToolProvider(provider), 'recovery')
  const middleware = await strategy.createMiddleware({}, middlewareContext('tenant', 'org', 'user'))
  expect(JSON.parse(await middleware.tools[0].invoke({}))).toMatchObject({
    resultStatus: 'unavailable',
    operationId: 'op'
  })
  expect(provider.commits).toBe(2)
  provider.denied = true
  await expect(definition.execute({}, mcpContext('tenant', 'org', 'user'))).rejects.toThrow('authorization_denied')
  expect(provider.commits).toBe(2)
})
it('requires every output recovery union branch to be a strict object', () => {
  @XpertToolProvider({ provider: 'invalid_union', componentKey: 'invalid-union', name: 'Invalid' })
  class Invalid {
    @XpertTool({
      name: 'invalid_union',
      description: 'Invalid recovery declaration.',
      inputSchema: z.object({}).strict(),
      outputSchema: z.union([z.object({ ok: z.boolean() }).strict(), z.object({ value: z.string() })]),
      mcp
    })
    run() {
      return { ok: true }
    }
  }
  expect(() => describeXpertToolProvider(new Invalid())).toThrow('strict Zod object')
})

@XpertToolProvider({
  provider: 'extended',
  componentKey: 'extended',
  name: 'Extended',
  defaultMiddleware: 'extended',
  middlewares: [{ provider: 'extended', meta: middlewareMeta('extended') }]
})
class ExtendedProvider {
  calls = 0
  lastCapabilities?: XpertBusinessToolContext['capabilities']
  getMcpExtensions() {
    return {
      resources: [{ key: 'status', uri: 'test://status', read: async () => ({ contents: [] }) }],
      resourceTemplates: [
        {
          key: 'item',
          uriTemplate: 'test://items/{id}',
          arguments: { id: { required: true } },
          read: async () => ({ contents: [] })
        }
      ],
      prompts: [{ key: 'guide', name: 'guide', get: async () => ({ messages: [] }) }]
    }
  }
  @XpertTool({
    name: 'extended_tool',
    description: 'Optional native project, explicit MCP project.',
    inputSchema: z.object({ projectId: z.string().optional() }).strict(),
    resultFormat: 'tool_result',
    middleware: true,
    mcp: {
      ...mcp,
      inputSchema: z.object({ projectId: z.string().min(1) }).strict(),
      task: { mode: 'optional', maxLifetimeMs: 60000 }
    }
  })
  execute(_input: object, context: XpertBusinessToolContext) {
    this.calls++
    this.lastCapabilities = context.capabilities
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: { files: Boolean(context.host.files), tenant: context.tenantId }
    }
  }
}

describe('decorated capability extensions', () => {
  it('retains resources, templates, prompts and task policy without requiring an invented output schema', async () => {
    const provider = new ExtendedProvider()
    const toolset = await new DecoratedToolsetStrategy(provider).create({ name: 'Extended' })
    const definitions = toolset.getMcpCapabilityDefinitions()!
    expect(definitions.resources?.[0].key).toBe('status')
    expect(definitions.resourceTemplates?.[0].key).toBe('item')
    expect(definitions.prompts?.[0].key).toBe('guide')
    const tool = definitions.tools![0]
    expect(tool.task).toEqual({ mode: 'optional', maxLifetimeMs: 60000 })
    expect(tool.outputSchema).toBeUndefined()
    await expect(tool.execute({}, mcpContext('tenant-a', 'org-a', 'user-a'))).rejects.toThrow()
    expect(provider.calls).toBe(0)
    const result = await tool.execute({ projectId: 'p1' }, mcpContext('tenant-a', 'org-a', 'user-a'))
    expect(result.structuredContent).toEqual({ files: false, tenant: 'tenant-a' })
    expect(result.content).toContainEqual({ type: 'text', text: 'ok' })
  })

  it('rejects invalid task lifetimes and malformed content even without an output schema', async () => {
    @XpertToolProvider({ provider: 'invalid_task', componentKey: 'invalid-task', name: 'Invalid task' })
    class InvalidTask {
      @XpertTool({
        name: 'invalid_task',
        description: 'Invalid task policy.',
        inputSchema,
        outputSchema,
        middleware: false,
        mcp: { ...mcp, task: { mode: 'optional', maxLifetimeMs: 0 } }
      })
      execute() {
        return { value: 'ok', surface: 'mcp' }
      }
    }
    expect(() => describeXpertToolProvider(new InvalidTask())).toThrow('invalid task execution policy')
    await expect(
      parseDecoratedToolResult({ content: [{ type: 'image', mimeType: 'text/html', data: 'x' }] })
    ).rejects.toThrow()
  })

  it('passes execution-scoped files to native methods and does not share them with another call', async () => {
    const provider = new ExtendedProvider()
    const adapter = new DecoratedAgentMiddlewareStrategy(provider, describeXpertToolProvider(provider), 'extended')
    const context = middlewareContext('tenant-a', 'org-a', 'user-a')
    context.runtime.capabilities = new DefaultRuntimeCapabilityRegistry().register('platform.workspace.files', {
      marker: 'scoped'
    })
    const first = await adapter.createMiddleware({}, context)
    const second = await adapter.createMiddleware({}, middlewareContext('tenant-b', 'org-b', 'user-b'))
    const firstResult = await first.tools![0].invoke({})
    expect(provider.lastCapabilities).toBe(context.runtime.capabilities)
    const secondResult = await second.tools![0].invoke({})
    expect(provider.lastCapabilities).toBeUndefined()
    expect(JSON.stringify(firstResult)).toContain('\\"files\\":true')
    expect(JSON.stringify(secondResult)).toContain('\\"files\\":false')
  })
})

it('separates opted-in Agent display text from decorated business inputs without parsing twice', async () => {
  const handle = jest.fn()
  const schema = agentToolSchema({ value: z.string().transform((value) => value.length) })
    .extend({ limit: z.number().default(10) })
    .refine((input) => input.value <= input.limit)

  @XpertToolProvider({
    provider: 'display_test',
    componentKey: 'display-test',
    name: 'Display',
    defaultMiddleware: 'display',
    middlewares: [{ provider: 'display', meta: middlewareMeta('display') }]
  })
  class DisplayProvider {
    readonly validateConfig = jest.fn()

    @XpertTool({ name: 'read_value', description: 'Read value.', inputSchema: schema, middleware: true })
    read(input: { value: number; limit: number }) {
      handle(input)
      return { ok: true }
    }

    @XpertTool({
      name: 'business_summary',
      description: 'Save business summary.',
      inputSchema: z.object({ changeSummary: z.string() }).strict(),
      middleware: true
    })
    save(input: { changeSummary: string }) {
      handle(input)
      return { ok: true }
    }
  }
  const provider = new DisplayProvider()
  const strategy = new DecoratedAgentMiddlewareStrategy(provider, describeXpertToolProvider(provider), 'display')
  const middleware = await strategy.createMiddleware({}, middlewareContext('tenant', 'org', 'user'))
  const read = middleware.tools.find((tool) => tool.name === 'read_value')!
  const save = middleware.tools.find((tool) => tool.name === 'business_summary')!
  await read.invoke({ value: 'one', changeSummary: 'Read value' })
  await expect(read.invoke({ value: 'one', limit: 1, changeSummary: 'Read value' })).rejects.toThrow()
  await save.invoke({ changeSummary: 'business data' })
  expect(handle.mock.calls).toEqual([[{ value: 3, limit: 10 }], [{ changeSummary: 'business data' }]])
})

import type { StructuredToolInterface } from '@langchain/core/tools'
import { convertToOpenAITool } from '@langchain/core/utils/function_calling'
import { z } from 'zod/v3'
import { agentToolSchema, defineAgentTool } from './agent-tool'

describe('Agent tool display fields', () => {
  it('exposes the same strict optional input for schemas and structured tools', () => {
    const shape = { project: z.string().min(1) }
    const original = z.object(shape).strict()
    const action = defineAgentTool((input) => input.project, { name: 'read_project', schema: original })
    const parameters = convertToOpenAITool(action).function.parameters
    expect(parameters).toMatchObject({
      properties: { changeSummary: { type: 'string', maxLength: 240 }, project: { type: 'string' } },
      required: ['project'],
      additionalProperties: false
    })
    expect(original.safeParse({ project: 'demo', changeSummary: 'check' }).success).toBe(false)
    for (const schema of [agentToolSchema(shape), action.schema]) {
      expect(schema.parse({ project: 'demo', changeSummary: '  检查  ' }).changeSummary).toBe('检查')
      expect(schema.safeParse({ project: 'demo', changeSummary: 'x'.repeat(240) }).success).toBe(true)
      for (const extra of [{ changeSummary: 'x'.repeat(241) }, { changeSummary: null }, { extra: true }])
        expect(schema.safeParse({ project: 'demo', ...extra }).success).toBe(false)
    }
  })

  it('strips only top-level display text and preserves validated defaults, transforms, config and metadata', async () => {
    const normalize = jest.fn((value: string) => value.toUpperCase())
    const handle = jest.fn()
    const action = defineAgentTool(
      (input, config) => {
        handle(input, config.configurable?.['projectId'])
        return input.value
      },
      {
        name: 'read_result',
        metadata: { toolName: { zh_Hans: '查看结果' } },
        schema: z
          .object({
            value: z.string().default('one').transform(normalize),
            context: z.object({ changeSummary: z.string() }).strict()
          })
          .strict()
      }
    )
    const context = { changeSummary: 'business value' }
    for (const args of [{ context }, { context, changeSummary: 'Read result' }])
      await expect(action.invoke(args, { configurable: { projectId: 'project' } })).resolves.toBe('ONE')
    expect(normalize).toHaveBeenCalledTimes(2)
    expect(handle.mock.calls).toEqual(Array(2).fill([{ value: 'ONE', context }, 'project']))
    expect(action.metadata).toEqual({ toolName: { zh_Hans: '查看结果' } })
    const registered: StructuredToolInterface = action
    for (const invalid of [{ changeSummary: 'no context' }, { context, unknown: true }, { context, changeSummary: 1 }])
      await expect(registered.invoke(invalid)).rejects.toThrow()
    expect(handle).toHaveBeenCalledTimes(2)
  })

  it('does not replace a business parameter or loosen a catchall', () => {
    const shape = { changeSummary: z.number() }
    expect(() => agentToolSchema(shape)).toThrow('reserved')
    expect(() => defineAgentTool(() => 'ok', { name: 'conflict', schema: z.object(shape).strict() })).toThrow(
      'reserved'
    )
    const schema = z.object({ title: z.string() }).strict().catchall(z.string())
    expect(() => defineAgentTool(() => 'ok', { name: 'catchall', schema })).toThrow('catchall')
  })
})

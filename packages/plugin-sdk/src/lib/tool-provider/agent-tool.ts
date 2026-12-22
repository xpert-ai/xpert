import { tool, type ToolParams, type ToolRunnableConfig } from '@langchain/core/tools'
import { z } from 'zod/v3'

const displayFields = {
  changeSummary: z
    .string()
    .trim()
    .max(240)
    .optional()
    .describe("Optional display text describing the intended action in the user's language.")
}

// A field marker survives object extension and works across separate plugin and host SDK bundles.
const displayField = Symbol.for('@xpert-ai/plugin-sdk/agent-tool-display-field')
Object.defineProperty(displayFields.changeSummary, displayField, { value: true })

type AgentSchema<Shape extends z.ZodRawShape> = z.ZodObject<
  z.objectUtil.extendShape<Shape, typeof displayFields>,
  'strict'
>

function withDisplayFields<Shape extends z.ZodRawShape>(schema: z.ZodObject<Shape, 'strict'>): AgentSchema<Shape> {
  if (schema._def.unknownKeys !== 'strict' || schema._def.catchall._def.typeName !== 'ZodNever') {
    throw new TypeError('Agent tools require a strict Zod object without a catchall')
  }
  if (Object.prototype.hasOwnProperty.call(schema.shape, 'changeSummary')) {
    throw new TypeError('changeSummary is reserved for Agent tool display text')
  }
  return schema.extend(displayFields)
}

/** Strict Agent input with optional display metadata, separate from business fields. */
export function agentToolSchema<Shape extends z.ZodRawShape>(shape: Shape) {
  return withDisplayFields(z.object(shape).strict())
}

export function hasAgentToolDisplayFields(schema: z.ZodTypeAny): boolean {
  // The decorated provider only permits refinements around a strict object.
  while (schema._def.typeName === 'ZodEffects') schema = schema._def.schema
  const field = schema._def.typeName === 'ZodObject' && schema._def.shape().changeSummary
  return Boolean(field && displayField in field)
}

export function businessInput<T extends object>(input: T & { changeSummary?: string }) {
  const { changeSummary: _, ...business } = input
  return business
}

/** Defines a structured Agent tool whose handler receives only validated business fields. */
export function defineAgentTool<Shape extends z.ZodRawShape, Result>(
  handler: (
    input: Omit<z.output<AgentSchema<Shape>>, 'changeSummary'>,
    config: ToolRunnableConfig
  ) => Result | Promise<Result>,
  fields: ToolParams & {
    name: string
    description?: string
    returnDirect?: boolean
    schema: z.ZodObject<Shape, 'strict'>
  }
) {
  const schema = withDisplayFields(fields.schema)
  return tool((input, config) => handler(businessInput(input), config), { ...fields, schema })
}

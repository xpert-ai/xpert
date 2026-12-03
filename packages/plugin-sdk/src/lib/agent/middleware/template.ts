import type { AssistantTemplateDependencies } from '@xpert-ai/contracts'
import { z } from 'zod/v3'

export type MiddlewareTemplateValue =
  | string
  | number
  | boolean
  | null
  | MiddlewareTemplateValue[]
  | { [key: string]: MiddlewareTemplateValue }
export type MiddlewareTemplateOptions = { [key: string]: MiddlewareTemplateValue }

function jsonValue(depth: number): z.ZodType<MiddlewareTemplateValue> {
  const scalar = z.union([z.string().max(32000), z.number().finite(), z.boolean(), z.null()])
  if (depth === 0) return scalar
  const child = jsonValue(depth - 1)
  return z.union([scalar, z.array(child).max(1000), z.record(child)])
}

/** Bounds the data envelope; custom provider policies must also validate their own option schema. */
export const middlewareTemplateOptionsSchema = z.record(jsonValue(8))

/** Provider-owned, synchronous template conversion. Never executes tools or resolves credentials. */
export type AgentMiddlewareTemplatePolicy =
  | {
      kind: 'options'
      /** Validates instance options and returns only reusable settings, excluding local bindings. */
      exportOptions(options: unknown): MiddlewareTemplateOptions
      /** Validates imported settings; may retain compatible bindings from this instance on upgrade. */
      importOptions(options: unknown, previousOptions?: unknown): MiddlewareTemplateOptions
    }
  | {
      kind: 'dependencies'
      /** The installer rebuilds this node from declared dependencies instead of copying instance IDs. */
      validateDependencies(dependencies: AssistantTemplateDependencies | undefined): void
    }

import { IWorkflowNode, WorkflowNodeTypeEnum } from './xpert-workflow.model'
import { I18nObject, I18nText, IconDefinition, letterStartSUID } from '../types'
import { TXpertFeatureKey, TXpertGraph, TXpertTeamNode } from './xpert.model'
import { JsonSchemaObjectType } from './types'
import type { SkillSlashCommand } from './skill.model'

export const LEGACY_SANDBOX_COMPRESSION_MIDDLEWARE_NAME = 'SandboxCompressionMiddleware'
export const CONTEXT_COMPRESSION_MIDDLEWARE_NAME = 'ContextCompressionMiddleware'
export const XPERT_FILE_MEMORY_MIDDLEWARE_NAME = 'XpertFileMemoryMiddleware'
export const SKILLS_MIDDLEWARE_NAME = 'skillsMiddleware'

export interface IWFNMiddleware extends IWorkflowNode {
  type: WorkflowNodeTypeEnum.MIDDLEWARE
  provider: string
  /**
   * Required middlewares are always loaded at runtime and hidden from user-facing runtime selectors.
   */
  required?: boolean
  /** Omission uses an empty configuration; explicit values are validated by the middleware. */
  options?: Record<string, any>
  tools?: Record<string, TMiddlewareToolConfig | boolean>
}

export type TMiddlewareToolConfig = {
  enabled?: boolean
}

/** Authoring preview keeps display titles separate from callable tool names. */
export type TAgentMiddlewareTool = {
  name: string
  title?: I18nText
  description?: string
  schema?: JsonSchemaObjectType
}

export function isMiddlewareToolEnabled(config?: TMiddlewareToolConfig | boolean) {
  if (typeof config === 'boolean') {
    return config
  }
  return config?.enabled !== false
}

export function isRequiredMiddleware(entity?: Pick<IWFNMiddleware, 'required'> | null) {
  return entity?.required === true
}

/** Default only omitted options. Preserve null and other invalid values for provider validation. */
export function normalizeMiddlewareOptions<T>(options: T | undefined): T | Record<string, never> {
  return options === undefined ? {} : options
}

export function genXpertMiddlewareKey() {
  return letterStartSUID('Middleware_')
}

export function normalizeMiddlewareProvider(provider?: string | null): string {
  if (provider === LEGACY_SANDBOX_COMPRESSION_MIDDLEWARE_NAME) {
    return CONTEXT_COMPRESSION_MIDDLEWARE_NAME
  }

  return provider ?? ''
}

export function normalizeMiddlewareNode<T extends TXpertTeamNode>(node: T): T {
  if (node?.type !== 'workflow' || node.entity?.type !== WorkflowNodeTypeEnum.MIDDLEWARE) {
    return node
  }

  const entity = node.entity as IWFNMiddleware
  const provider = normalizeMiddlewareProvider(entity.provider)
  if (provider === entity.provider) {
    return node
  }

  return {
    ...node,
    entity: {
      ...entity,
      provider
    }
  } as T
}

export function normalizeMiddlewareNodes<T extends TXpertTeamNode>(nodes?: T[] | null): T[] {
  return (nodes ?? []).map((node) => normalizeMiddlewareNode(node))
}

export type TAgentMiddlewareMeta = {
  name: string
  label: I18nObject
  icon?: IconDefinition
  description?: I18nObject
  configSchema?: JsonSchemaObjectType
  features?: Array<TXpertFeatureKey | string>
  /** Optional display labels keyed by declared Feature identifier; never grants capabilities. */
  featureLabels?: Record<string, I18nObject>
  slashCommands?: SkillSlashCommand[]
  builtin?: boolean
  /**
   * Marks a middleware as deprecated while keeping it selectable/visible for migration.
   */
  deprecated?: boolean
  /**
   * Optional user-facing migration guidance shown when the middleware is deprecated.
   */
  deprecationMessage?: I18nObject
}

export type TAgentMiddlewareSource =
  | {
      kind: 'builtin'
    }
  | {
      kind: 'plugin'
      pluginName: string
      displayName: I18nText
      icon?: IconDefinition
    }

export type TAgentMiddlewareDescriptor = {
  meta: TAgentMiddlewareMeta
  source: TAgentMiddlewareSource
}

export function isUserAddableAgentMiddleware(meta?: Pick<TAgentMiddlewareMeta, 'builtin'> | null) {
  return meta?.builtin !== true
}

const normalizeNodeKey = (key: string) => key?.split('/')?.[0]

export function getAgentMiddlewareNodes(graph: TXpertGraph, agentKey: string): TXpertTeamNode[] {
  const middlewares =
    graph.connections
      ?.filter((conn) => conn.type === 'workflow' && conn.from === agentKey)
      .map((conn) => {
        const to = normalizeNodeKey(conn.to)
        return graph.nodes?.find((node) => node.key === to)
      })
      .filter((node) => (node?.entity as unknown as IWorkflowNode).type === WorkflowNodeTypeEnum.MIDDLEWARE) ?? []
  return middlewares
}

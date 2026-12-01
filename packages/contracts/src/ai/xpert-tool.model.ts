import type { JSONValue } from '../core.model'
import type { LocalizedText, ToolActivity } from '@xpert-ai/chatkit-types'
import type { JSONSchema4 } from 'json-schema'
import { IBasePerTenantAndOrganizationEntityModel } from '../base-entity.model'
import { I18nObject } from '../types'
import { DefaultModelRole, LegacyProviderRole } from './default-model-role'
import { TAvatar } from '../types'
import { IXpertToolset } from './xpert-toolset.model'

/**
 * Optional allowlist for tool details visible to conversation participants.
 * Without a declaration, ordinary tool inputs, results and errors are visible.
 * A declaration exposes only the phases and values it explicitly projects.
 */
export interface PublicToolPresentation {
  tool: string
  input?: (args: unknown) => JSONValue | undefined
  output?: (content: unknown) => JSONValue | undefined
  error?: (error: unknown) => string | undefined
  /** Opt in to validated immutable image attachments from the ToolMessage artifact. */
  attachments?: 'images'
}

/** Tool-owned display hints. These never grant access to private input or output. */
export interface ToolDisplayDeclaration {
  tool: string
  /** Localized action identity derived only from participant-visible input. */
  title?: (publicInput: JSONValue) => LocalizedText | undefined
  activity?: ToolActivity | ((input: unknown) => ToolActivity | undefined)
  target?: (publicInput: JSONValue) => string | undefined
  outputSummary?: LocalizedText
  outputMode?: 'summary' | 'preview'
}

/**
 * Tools for Xpert
 */
export interface IXpertTool extends IBasePerTenantAndOrganizationEntityModel, XpertToolType {}

export type XpertToolType = {
  name: string
  label?: I18nObject | string
  description?: string
  avatar?: TAvatar
  /**
   * @deprecated use disabled
   */
  enabled?: boolean
  /**
   * Is disabled in toolset
   */
  disabled?: boolean

  options?: Record<string, any>
  /**
   * Schema of tool
   */
  schema?: Record<string, any> | TXpertToolEntity | IBuiltinTool
  /**
   * Default input parameters of tool
   */
  parameters?: Record<string, any>

  /**
   * Priority role of AI provider
   * @deprecated Use defaultModelRole. Legacy serialized field remains readable.
   */
  aiProviderRole?: LegacyProviderRole
  defaultModelRole?: DefaultModelRole

  toolset?: IXpertToolset
  toolsetId?: string

  // Temporary properties
  provider?: IBuiltinTool
}

export type TToolProviderIdentity = {
  name: string
  author: string
  label: I18nObject
  provider: string
  entity?: string
}

interface ToolParameterOption {
  value: string
  label: I18nObject
}

export enum ToolParameterType {
  STRING = 'string',
  NUMBER = 'number',
  BOOLEAN = 'boolean',
  ARRAY = 'array',
  SELECT = 'select',
  SECRET_INPUT = 'secret-input',
  FILE = 'file'
}

export enum ToolParameterForm {
  SCHEMA = 'schema', // should be set while adding tool
  FORM = 'form', // should be set before invoking tool
  LLM = 'llm' // will be set by LLM
}

export type TToolParameter = {
  name: string
  label: I18nObject
  human_description?: I18nObject
  placeholder?: I18nObject
  type: ToolParameterType
  form: ToolParameterForm
  llm_description?: string
  required?: boolean
  default?: number | string
  min?: number
  max?: number
  options?: ToolParameterOption[]
  items?: {
    type: ToolParameterType
  }

  /**
   * Is visible for ai tool parameters
   */
  visible?: boolean
}

export interface ApiToolBundle {
  /**
   * This interface is used to store the schema information of an api based tool,
   * such as the url, the method, the parameters, etc.
   */

  // server_url
  server_url: string
  // method
  method: string
  // summary
  summary?: string
  // operation_id
  operation_id?: string
  /**
   * parameters
   * @deprecated use schema
   */
  parameters?: TToolParameter[]
  schema?: JSONSchema4
  // author
  author: string
  // icon
  icon?: string
  // openapi operation
  openapi: Record<string, any>
}

export interface IBuiltinTool {
  identity: TToolProviderIdentity
  description: {
    human: I18nObject
    llm: string
  }
  /**
   * Definition of input parameters (yaml schema)
   */
  parameters?: TToolParameter[]
  /**
   * Schema of tool (zod/json-schema)
   */
  schema?: any
  /**
   * @deprecated how to use?
   */
  entity?: string
}

// Types for OData
export type TXpertToolEntity = {
  name: string
  method: 'create' | 'get' | 'query' | 'update' | 'delete'
  entity: string
  path: string
  /**
   * Definition of properties
   */
  parameters: Partial<TToolParameter>[]

  description?: string
}

export const TOOL_NAME_REGEX = /^[a-zA-Z0-9_-]+$/

// Helper functions for tools
/**
 *
 * @param tool Tool
 * @param disableToolDefault Is default disable tools
 * @returns Tool is enabled?
 */
export function isToolEnabled(tool: IXpertTool, disableToolDefault = false) {
  let disabled = tool.disabled
  if (disabled == null && tool.enabled != null) {
    disabled = !tool.enabled
  }
  if (disabled == null) {
    disabled = disableToolDefault
  }
  return !disabled
}

/**
 * Tool is enabled?
 *
 * @deprecated use isToolEnabled
 */
export function isEnableTool(tool: IXpertTool, toolset: IXpertToolset) {
  let disabled = tool.disabled
  if (disabled == null && tool.enabled != null) {
    disabled = !tool.enabled
  }
  if (disabled == null) {
    disabled = toolset.options?.disableToolDefault
  }
  return !disabled
}

export function getEnabledTools(toolset: IXpertToolset) {
  if (!toolset) return null
  const disableToolDefault = toolset.options?.disableToolDefault
  const positions = toolset?.options?.toolPositions
  const tools = toolset?.tools?.filter((_) => isToolEnabled(_, disableToolDefault))
  return positions && tools
    ? tools.sort((a, b) => (positions[a.name] ?? Infinity) - (positions[b.name] ?? Infinity))
    : tools
}

export function getToolLabel(tool: IXpertTool): I18nObject | string {
  if (!tool) return ''
  if (tool.label) {
    return tool.label
  }
  const identity = (tool.schema as IBuiltinTool)?.identity
  if (identity) {
    return identity.label || tool.name || ''
  }
  return tool.name || ''
}

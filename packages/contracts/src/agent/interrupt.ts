import { I18nObject } from '../types'
import { TToolCall } from './graph'

export type TInterrupt<T = unknown> = {
  id?: string
  value?: T
  when?: 'during'
  resumable?: boolean
  ns?: string[]
}

/**
 *
 * Example:
 *
 * ```typescript
 *  const result = interrupt<TInterruptMessage<{ name: string }>, { projectId: string }>({
 *		category: 'BI',
 *		type: 'switch_project',
 *		title: {
 *			en_US: 'Switch project',
 *			zh_Hans: '切换项目'
 *		},
 *		message: {
 *			en_US: 'Please select a project or create a new one',
 *			zh_Hans: '请选择或创建一个新的项目'
 *		},
 *		data: { name: '' }
 *	})
 * ```
 */
export type TInterruptMessage<T = unknown> = {
  /**
   * Major categories of interrupt components
   */
  category: 'BI'
  /**
   * The specific type of interactive component
   */
  type: string
  /**
   * Title of the interrupt component
   */
  title: string | I18nObject
  /**
   * Message content of the interrupt component
   */
  message: string | I18nObject
  /**
   * Additional data
   */
  data?: T
}

export function isInterruptMessage(obj: unknown): obj is TInterruptMessage {
  return obj && typeof obj === 'object' && 'type' in obj && 'category' in obj
}

/** A pause whose producer owns confirmation and resume validation; it grants no execution permission. */
export interface TManagedInterrupt {
  /** The producer owns interaction and recovery; generic tool approval must not replace it. */
  handling: 'owner'
  /** Stable producer-defined semantics, independent of tool names and display text. */
  type: string
  /** Identifies the producer's pending request; it is not proof of confirmation. */
  requestId: string
  title: string
  message: string
}

export function isManagedInterrupt(value: unknown): value is TManagedInterrupt {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    'handling' in value &&
    value.handling === 'owner' &&
    'type' in value &&
    typeof value.type === 'string' &&
    value.type.trim().length > 0 &&
    'requestId' in value &&
    typeof value.requestId === 'string' &&
    value.requestId.trim().length > 0 &&
    'title' in value &&
    typeof value.title === 'string' &&
    'message' in value &&
    typeof value.message === 'string'
  )
}

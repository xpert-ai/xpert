import type { ReactNode } from 'react'

export type SchemaFormValues = Record<string, unknown>
export type SchemaFormText = string | Readonly<Record<string, string | undefined>> | null

type Source = { name: string; source?: string }
type Condition = Source & { value?: unknown; values?: readonly unknown[]; exists?: boolean; not?: boolean }

export interface SchemaFormUI {
  component?: string
  title?: SchemaFormText
  label?: SchemaFormText
  placeholder?: SchemaFormText
  description?: SchemaFormText
  help?: SchemaFormText
  inputs?: SchemaFormValues
  styles?: Readonly<Record<string, string>>
  cols?: number
  span?: number
  variable?: boolean
  multiple?: boolean
  selectUrl?: string
  revealable?: boolean
  /** An omitted value retains a stored secret in keep mode. An empty string is an unfinished replacement. */
  storedSecret?: 'keep' | 'replace'
  persist?: boolean
  enumLabels?: Readonly<Record<string, SchemaFormText | undefined>>
  depends?: readonly (string | (Source & { alias?: string }))[]
  visibleWhen?: Condition | readonly Condition[]
}

/** The subset of JSON Schema understood by the form. Validate external metadata at the View boundary. */
export interface SchemaFormField {
  type?: string | readonly string[]
  title?: SchemaFormText
  description?: SchemaFormText
  format?: string
  default?: unknown
  const?: unknown
  enum?: readonly unknown[]
  properties?: Readonly<Record<string, SchemaFormField>>
  required?: readonly string[]
  items?: SchemaFormField
  anyOf?: readonly SchemaFormField[]
  oneOf?: readonly SchemaFormField[]
  writeOnly?: boolean
  readOnly?: boolean
  /** View-supplied presence check for required composite values, such as an unconfigured picker. */
  isEmpty?: (value: unknown) => boolean
  minimum?: number
  maximum?: number
  multipleOf?: number
  minItems?: number
  maxItems?: number
  minLength?: number
  maxLength?: number
  'x-ui'?: SchemaFormUI
}

export interface SchemaWidgetProps {
  field: SchemaFormField
  title: string
  path: string
  value: unknown
  onChange: (value: unknown) => void
  required: boolean
  disabled: boolean
  dependencies: SchemaFormValues
  context: SchemaFormValues
}

export type SchemaFormWidgets = Readonly<Record<string, (props: SchemaWidgetProps) => ReactNode>>

export interface SchemaFormProps {
  schema: SchemaFormField
  value: SchemaFormValues
  onChange: (value: SchemaFormValues) => void
  context?: SchemaFormValues
  locale?: string
  widgets?: SchemaFormWidgets
  /** Delay empty-field messages until blur. This does not change validation or submission. */
  deferRequiredErrors?: boolean
  disabled?: boolean
  columns?: number
  /** Splits a single model across sections without hiding dependencies or changing validation. */
  include?: (field: SchemaFormField, name: string) => boolean
  renderVariablePicker?: (props: SchemaWidgetProps) => ReactNode
}

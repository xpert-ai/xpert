import type { SchemaFormField, SchemaFormValues } from './types'
import type { Issue } from './messages'

// A partially typed JSON document is a draft, never a valid scalar value.
export class InvalidJson {
  constructor(readonly source: string) {}
}

export function isObject(value: unknown): value is SchemaFormValues {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function childPath(path: string, key: string | number) {
  return path + '/' + String(key).replace(/~/g, '~0').replace(/\//g, '~1')
}

export function visible(field: SchemaFormField, model: SchemaFormValues, context: SchemaFormValues) {
  const rules = field['x-ui']?.visibleWhen
  if (!rules) return true
  return (Array.isArray(rules) ? rules : [rules]).every((rule) => {
    const source = rule.source === 'context' ? context : model
    const value = Object.prototype.hasOwnProperty.call(source, rule.name) ? source[rule.name] : undefined
    const matches =
      rule.exists !== undefined
        ? (value != null) === rule.exists
        : Object.prototype.hasOwnProperty.call(rule, 'value')
          ? Object.is(value, rule.value)
          : rule.values
            ? rule.values.includes(value)
            : value != null
    return rule.not ? !matches : matches
  })
}

export function dependencies(field: SchemaFormField, model: SchemaFormValues, context: SchemaFormValues) {
  const entries: [string, unknown][] = []
  for (const item of field['x-ui']?.depends ?? []) {
    const dep = typeof item === 'string' ? { name: item } : item
    const source = dep.source === 'context' ? context : model
    if (Object.prototype.hasOwnProperty.call(source, dep.name) && source[dep.name] != null)
      entries.push([dep.alias || dep.name, source[dep.name]])
  }
  return Object.fromEntries(entries)
}

// Only switch on explicit constant discriminators. Other unions stay editable as JSON.
export function variants(field: SchemaFormField) {
  const branches = field.oneOf ?? field.anyOf ?? []
  const discriminator = Object.keys(branches[0]?.properties ?? {}).find((key) => {
    const values = branches.map((b) => b.properties?.[key]?.const)
    return !values.includes(undefined) && new Set(values).size === branches.length
  })
  return discriminator
    ? branches.map((schema) => ({ schema, discriminator, value: schema.properties?.[discriminator]?.const }))
    : []
}

export function activeField(field: SchemaFormField, value: unknown) {
  if (!field.oneOf && !field.anyOf) return field
  const selected = isObject(value) && variants(field).find((branch) => branch.value === value[branch.discriminator])
  return selected ? selected.schema : field
}

export function initialValue(field: SchemaFormField): unknown {
  if (field['x-ui']?.storedSecret) return undefined
  if (field.const !== undefined) return field.const
  if (field.default !== undefined) return structuredClone(field.default)
  if (field.type === 'object' || field.properties) return {}
  if (field.type === 'array') return []
  if (field.type === 'boolean') return false
  if (field.type === 'string') return ''
  return null
}

export function change(model: SchemaFormValues, key: string, value: unknown) {
  const next = { ...model, [key]: value }
  if (value === undefined) delete next[key]
  return next
}

function defaults(schema: SchemaFormField, values: SchemaFormValues, context: SchemaFormValues): SchemaFormValues {
  const output = { ...values }
  const fields = Object.entries(schema.properties ?? {})
  // Evaluate conditions against sibling defaults even if the controlling field appears later.
  const siblings = { ...values }
  for (const [name, field] of fields) {
    if (!Object.prototype.hasOwnProperty.call(values, name) || values[name] === undefined) {
      if (field['x-ui']?.storedSecret) {
        delete output[name]
        continue
      }
      const initial = field.const !== undefined ? field.const : field.default
      if (initial !== undefined) Object.defineProperty(siblings, name, { value: initial, enumerable: true })
    }
  }
  for (const [name, field] of fields) {
    if (!visible(field, siblings, context)) continue
    const value = Object.prototype.hasOwnProperty.call(siblings, name) ? siblings[name] : undefined
    const node = activeField(field, value)
    let next = value
    if (node.properties && !(value instanceof InvalidJson) && (value === undefined || isObject(value))) {
      const nested = defaults(node, isObject(value) ? value : {}, context)
      if (value !== undefined || Object.keys(nested).length) next = nested
    } else if (Array.isArray(value) && node.items) {
      const item = node.items
      next = value.map((v) =>
        isObject(v) && !(v instanceof InvalidJson) ? defaults(activeField(item, v), v, context) : v
      )
    }
    if (next !== undefined)
      Object.defineProperty(output, name, { value: next, enumerable: true, writable: true, configurable: true })
  }
  return output
}

export function numericBounds(field: SchemaFormField) {
  const inputs = field['x-ui']?.inputs
  const min = field.minimum ?? (typeof inputs?.min === 'number' ? inputs.min : undefined)
  const max = field.maximum ?? (typeof inputs?.max === 'number' ? inputs.max : undefined)
  const step = field.multipleOf ?? (typeof inputs?.step === 'number' && inputs.step > 0 ? inputs.step : undefined)
  return { min, max, step }
}

function validate(field: SchemaFormField, value: unknown, required: boolean): Issue | undefined {
  if (value instanceof InvalidJson) return { code: 'json' }
  const secret = field['x-ui']?.storedSecret
  if (secret) {
    if (secret === 'keep' && value === undefined) return
    if (typeof value !== 'string' || !value.trim()) return { code: 'required' }
  }
  if (required && field.isEmpty?.(value)) return { code: 'required' }
  if (value == null || (typeof value === 'string' && !value.trim())) {
    if (required) return { code: 'required' }
    if (value == null) return
  }
  if (field.const !== undefined && !Object.is(value, field.const)) return { code: 'invalid' }
  if (field.enum) {
    const choices = Array.isArray(value) ? value : [value]
    if (choices.some((v) => !field.enum?.includes(v))) return { code: 'invalid' }
  }
  if (typeof value === 'string') {
    if (field.type === 'array' || field.type === 'object' || field.properties) return { code: 'json' }
    if (field.minLength !== undefined && value.length < field.minLength)
      return { code: 'minLength', limit: field.minLength }
    if (field.maxLength !== undefined && value.length > field.maxLength)
      return { code: 'maxLength', limit: field.maxLength }
    const ui = field['x-ui']
    if (
      value.trim() &&
      (ui?.component === 'jsonValue' || (ui?.component === 'code-editor' && ui.inputs?.language === 'json'))
    ) {
      try {
        JSON.parse(value)
      } catch {
        return { code: 'json' }
      }
    }
  }
  if (field.type === 'number' || field.type === 'integer') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return { code: 'invalid' }
    if (field.type === 'integer' && !Number.isInteger(value)) return { code: 'integer' }
    const { min, max } = numericBounds(field)
    if (min !== undefined && value < min) return { code: 'minimum', limit: min }
    if (max !== undefined && value > max) return { code: 'maximum', limit: max }
    if (field.multipleOf && Math.abs(value / field.multipleOf - Math.round(value / field.multipleOf)) > 1e-8)
      return { code: 'multipleOf', limit: field.multipleOf }
  }
  if (field.type === 'boolean' && typeof value !== 'boolean') return { code: 'invalid' }
  if (field.type === 'string' && typeof value !== 'string') return { code: 'invalid' }
  if (field.type === 'object' && !isObject(value)) return { code: 'invalid' }
  if (field.type === 'array' && !Array.isArray(value)) return { code: 'invalid' }
  if (Array.isArray(value)) {
    const min = field.minItems ?? 0
    if (value.length < min) return { code: 'minItems', limit: min }
    if (field.maxItems !== undefined && value.length > field.maxItems)
      return { code: 'maxItems', limit: field.maxItems }
  }
}

/** Render and submit the same defaults. Issue keys use JSON Pointer paths. */
export function resolveSchemaForm(schema: SchemaFormField, value: SchemaFormValues, context: SchemaFormValues = {}) {
  const values = defaults(schema, value, context)
  const errors = new Map<string, Issue>()
  function visit(field: SchemaFormField, current: unknown, path: string, required: boolean) {
    const node = activeField(field, current)
    const issue = validate(node, current, required)
    if (issue) errors.set(path, issue)
    if (node === field && current != null && variants(field).length) errors.set(path, { code: 'invalid' })
    if (current instanceof InvalidJson) return
    if (isObject(current) || (required && node.properties)) {
      const model = isObject(current) ? current : {}
      for (const [name, child] of Object.entries(node.properties ?? {})) {
        if (!visible(child, model, context)) continue
        visit(
          child,
          Object.prototype.hasOwnProperty.call(model, name) ? model[name] : undefined,
          childPath(path, name),
          !!node.required?.includes(name)
        )
      }
    } else if (Array.isArray(current) && node.items) {
      const item = node.items
      current.forEach((v, i) => visit(item, v, childPath(path, i), true))
    }
  }
  visit(schema, values, '', true)
  return { values, errors, valid: errors.size === 0 }
}

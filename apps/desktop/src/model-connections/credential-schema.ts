import { resolveSchemaForm, type SchemaFormField, type SchemaFormValues } from '../ui'
import type { ConnectionSettings, Credentials, Field, Value } from '../usage/management'

function initial(field: Field) {
  if (field.type === 'secret-input') return undefined
  const value = field.default
  if (field.type === 'boolean') return value === true || value === 'true'
  if (value == null) return undefined
  if (field.type === 'int' || field.type === 'float') return value === '' ? undefined : Number(value)
  if (field.type === 'select' || field.type === 'radio') return value
  return String(value)
}

function property(field: Field): SchemaFormField {
  const base = { title: field.label, 'x-ui': { placeholder: field.placeholder } }
  switch (field.type) {
    case 'select':
    case 'radio':
      return {
        ...base,
        enum: field.options.map((option) => option.value),
        'x-ui': {
          ...base['x-ui'],
          component: field.type,
          enumLabels: Object.fromEntries(field.options.map((option) => [String(option.value), option.label]))
        }
      }
    case 'boolean':
      return { ...base, type: 'boolean' }
    case 'int':
      return { ...base, type: 'integer' }
    case 'float':
      return { ...base, type: 'number' }
    default:
      return {
        ...base,
        type: 'string',
        maxLength: field.max_length ?? undefined,
        writeOnly: field.type === 'secret-input',
        'x-ui': { ...base['x-ui'], component: field.type === 'text' ? 'textarea' : undefined }
      }
  }
}

function scalar(value: unknown): value is Value {
  return (
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value)) ||
    (typeof value === 'string' && !!value.trim())
  )
}

function activeFields(fields: Field[], draft: SchemaFormValues, modelType?: string) {
  // Providers can declare the same variable for different model types. Resolve conditions
  // before building JSON Schema properties so hidden branches cannot overwrite active ones.
  const resolved = new Map<string, { field: Field; value: unknown } | undefined>()
  function visible(entry: Pick<Field, 'show_on'>): boolean {
    return (
      entry.show_on?.every((rule) => {
        const value = rule.variable === '__model_type' ? modelType : lookup(rule.variable)?.value
        return value != null && String(value) === String(rule.value)
      }) ?? true
    )
  }
  function lookup(name: string): { field: Field; value: unknown } | undefined {
    if (resolved.has(name)) return resolved.get(name)
    // Break cyclic dependencies and support controllers declared after their dependents.
    resolved.set(name, undefined)
    const field = fields.find((item) => item.variable === name && visible(item))
    if (!field) return
    let value = Object.hasOwn(draft, name) ? draft[name] : initial(field)
    const options = field.options.filter(visible)
    if ((field.type === 'select' || field.type === 'radio') && !options.some((o) => o.value === value))
      value = undefined
    const result = { field: { ...field, options }, value }
    resolved.set(name, result)
    return result
  }

  return Array.from(new Set(fields.map((field) => field.variable)))
    .map(lookup)
    .filter((entry) => entry !== undefined)
}

export function resolveCredentialForm(
  fields: Field[],
  draft: SchemaFormValues,
  modelType?: string,
  settings?: ConnectionSettings
) {
  const active = activeFields(fields, { ...settings?.values, ...draft }, modelType)
  const changes: Record<string, Value | null> = {}
  const value = Object.fromEntries(active.map(({ field, value }) => [field.variable, value]))
  if (settings) {
    // Compare effective defaults, not the raw stored record. Renaming must never materialize defaults.
    const baseline = Object.fromEntries(
      activeFields(fields, settings.values, modelType).map(({ field, value }) => [field.variable, value])
    )
    for (const key of new Set([...Object.keys(baseline), ...Object.keys(value)])) {
      const before = scalar(baseline[key]) ? baseline[key] : null
      const after = scalar(value[key]) ? value[key] : null
      if (!Object.is(before, after)) changes[key] = after
    }
  }
  const replace =
    !!settings?.configuredSecrets.length && settings.endpointFields.some((key) => Object.hasOwn(changes, key))
  const schema: SchemaFormField = {
    type: 'object',
    properties: Object.fromEntries(
      active.map(({ field }) => {
        const item = property(field)
        if (item.writeOnly && settings?.configuredSecrets.includes(field.variable))
          item['x-ui'] = { ...item['x-ui'], storedSecret: replace ? 'replace' : 'keep' }
        return [field.variable, item]
      })
    ),
    required: active.filter(({ field }) => field.required).map(({ field }) => field.variable)
  }
  const { values, valid } = resolveSchemaForm(schema, value)
  const credentials: Credentials = Object.fromEntries(
    Object.entries(values).filter((entry): entry is [string, Value] => scalar(entry[1]))
  )
  const editing =
    Object.keys(changes).length > 0 || !!settings?.configuredSecrets.some((key) => value[key] !== undefined)
  return { schema, value, credentials, valid, changes, editing, replace }
}

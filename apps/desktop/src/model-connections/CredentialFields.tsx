import { useState } from 'react'
import { getLocale } from '../i18n'
import { SchemaForm, type SchemaFormValues } from '../ui'
import type { ConnectionSettings, Field } from '../usage/management'
import { resolveCredentialForm } from './credential-schema'

export function useCredentials(fields: Field[], modelType?: string, settings?: ConnectionSettings) {
  const [draft, setDraft] = useState<SchemaFormValues>({})
  const form = resolveCredentialForm(fields, draft, modelType, settings)
  function change(next: SchemaFormValues) {
    // Retain only edits, so switching model type uses that branch's own defaults.
    // A cleared default must remain empty, even when SchemaForm omits the key.
    const edited = { ...draft }
    for (const [key, value] of Object.entries(form.value)) {
      const input = Object.hasOwn(next, key) ? next[key] : undefined
      if (Object.is(input, value)) continue
      if (input === undefined && form.schema.properties?.[key]?.writeOnly) delete edited[key]
      else edited[key] = input ?? null
    }
    setDraft(edited)
  }
  return { ...form, change }
}

export function CredentialFields({
  form,
  disabled,
  onChange
}: {
  form: ReturnType<typeof useCredentials>
  disabled: boolean
  onChange?: () => void
}) {
  return (
    <SchemaForm
      schema={form.schema}
      value={form.value}
      locale={getLocale()}
      deferRequiredErrors
      disabled={disabled}
      onChange={(next) => {
        form.change(next)
        onChange?.()
      }}
    />
  )
}

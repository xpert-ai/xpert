import { FormControl, FormRecord, Validators } from '@angular/forms'
import {
  getConnectorAuthMethods,
  type ConnectorAppCredentialField,
  type ConnectorAuthMethodDefinition,
  type ConnectorStatus,
  type ConnectorStrategyDefinition
} from '@xpert-ai/plugin-sdk/connector'

export type ConnectorCredentialForm = FormRecord<FormControl<string>>

export function connectorAuthMethods(definition: ConnectorStrategyDefinition | null) {
  return definition ? getConnectorAuthMethods(definition).filter((method) => !method.deprecated) : []
}

export function connectorCredentialForm(method?: ConnectorAuthMethodDefinition | null) {
  return method?.type === 'oauth2' ? method.appCredentials : method?.credentials
}

export function connectorCredentialFields(method?: ConnectorAuthMethodDefinition | null) {
  return connectorCredentialForm(method)?.fields ?? []
}

export function isConnectorSecretField(field: ConnectorAppCredentialField) {
  return field.type === 'password' || field.secret === true
}

export function createConnectorCredentialForm(
  method: ConnectorAuthMethodDefinition | undefined,
  isActiveBinding: boolean
) {
  const form = new FormRecord<FormControl<string>>({
    authMethodId: new FormControl(method?.id ?? '', { nonNullable: true, validators: [Validators.required] })
  })
  if (method) configureConnectorCredentialControls(form, method, isActiveBinding)
  return form
}

export function configureConnectorCredentialControls(
  form: ConnectorCredentialForm,
  method: ConnectorAuthMethodDefinition,
  isActiveBinding: boolean
) {
  for (const name of Object.keys(form.controls)) {
    if (name !== 'authMethodId') form.removeControl(name)
  }
  const definition = connectorCredentialForm(method)
  for (const field of definition?.fields ?? []) {
    const secret = isConnectorSecretField(field)
    const defaultValue = secret ? undefined : definition?.defaultValues?.[field.name]
    const requireInput = field.required && !(secret && isActiveBinding && method.type === 'api_key')
    form.addControl(
      field.name,
      new FormControl(defaultValue == null ? '' : String(defaultValue), {
        nonNullable: true,
        validators: requireInput ? [Validators.required] : []
      })
    )
  }
}

export function extractConnectorCredentialValues(form: ConnectorCredentialForm, method: ConnectorAuthMethodDefinition) {
  const values: Record<string, unknown> = {}
  for (const field of connectorCredentialFields(method)) {
    const value = form.controls[field.name]?.value
    if (value !== undefined && value !== '') values[field.name] = value
  }
  return Object.keys(values).length ? { values } : {}
}

export function normalizeConnectorSelection(value: string | number | Array<string | number>) {
  const selected = Array.isArray(value) ? value[0] : value
  return selected == null ? '' : String(selected)
}

export function connectorAccountSummary(profile?: Record<string, unknown> | null) {
  if (!profile) return null
  for (const key of ['email', 'name', 'userId', 'openId']) {
    const value = profile[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return null
}

export function connectorStatusLabel(status: ConnectorStatus | 'not_configured') {
  switch (status) {
    case 'active':
      return 'XP.Xpert.ConnectorStatusConnected'
    case 'pending':
      return 'XP.Xpert.ConnectorStatusPending'
    case 'expired':
      return 'XP.Xpert.ConnectorStatusExpired'
    case 'error':
      return 'XP.Xpert.ConnectorStatusError'
    case 'disconnected':
      return 'XP.Xpert.ConnectorStatusDisconnected'
    case 'not_configured':
      return 'XP.Explore.Application.Connectors.NotConfigured'
  }
}

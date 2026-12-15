import { BadRequestException } from '@nestjs/common'
import type {
    ConnectorAppCredentialPayload,
    ConnectorAuthMethodDefinition,
    ConnectorConnectRequest
} from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { isDeepStrictEqual } from 'node:util'
import { parseConnectorValues } from './connector-credential'

const MASKED_SECRET_PATTERN = /^\*+$/

export function isMaskedSecretPlaceholder(value: unknown): boolean {
    return typeof value === 'string' && MASKED_SECRET_PATTERN.test(value.trim())
}

/**
 * Enforce write-only semantics for `secret` / `password` connector fields:
 * - Reject masked placeholder strings (e.g. `****`) so they never overwrite real secrets.
 * - Preserve existing stored secret values when reconnecting an active `api_key` binding with blank secret inputs.
 */
export function applyConnectorSecretFieldPolicy(
    authMethod: ConnectorAuthMethodDefinition,
    rawInput: Record<string, unknown> | undefined,
    existingCredentialData?: Record<string, unknown> | null
): Record<string, unknown> | undefined {
    const form = authMethod.type === 'oauth2' ? authMethod.appCredentials : authMethod.credentials
    const secretFields = (form?.fields ?? []).filter((field) => field.secret || field.type === 'password')
    if (!secretFields.length) {
        return rawInput
    }

    const next = { ...rawInput }
    const previous = authMethod.type === 'api_key' ? existingCredentialData : null
    const secrets = new Set(secretFields.map(({ name }) => name))
    // Cloud text controls serialize primitives with String(). Restore only exact
    // round trips of declared public fields, including their original runtime type.
    if (previous) {
        for (const field of form.fields) {
            const stored = previous[field.name]
            if (secrets.has(field.name) || field.type !== 'text') continue
            if (
                (typeof stored === 'boolean' || (typeof stored === 'number' && Number.isFinite(stored))) &&
                next[field.name] === String(stored)
            ) {
                next[field.name] = stored
            }
        }
    }
    // The contract has no target discriminator. Require fresh secrets for any
    // changed public setting, including additional provider-specific inputs.
    const configurationChanged =
        previous &&
        Object.entries(next).some(([name, value]) => !secrets.has(name) && !isDeepStrictEqual(value, previous[name]))
    for (const { name } of secretFields) {
        const submitted = next[name]
        if (isMaskedSecretPlaceholder(submitted)) {
            throw new BadRequestException(
                t('server-ai:Error.ConnectorSecretMaskRejected', {
                    field: name,
                    defaultValue: `Connector secret field '${name}' cannot use a masked placeholder value`
                })
            )
        }
        if (!previous || !isBlankCredential(submitted) || isBlankCredential(previous[name])) continue
        if (configurationChanged) throw new BadRequestException(t('server-ai:Error.ConnectorSecretReentryRequired'))
        next[name] = previous[name]
    }
    return Object.keys(next).length ? next : rawInput
}

function isBlankCredential(value: unknown) {
    return value == null || (typeof value === 'string' && !value.trim())
}

export function resolveConnectorValues(
    authMethod: ConnectorAuthMethodDefinition,
    input: ConnectorConnectRequest,
    existingCredentialData?: Record<string, unknown> | null
) {
    const form = authMethod.type === 'oauth2' ? authMethod.appCredentials : authMethod.credentials
    const submitted = input.values ?? input.app
    const raw = submitted == null ? undefined : parseConnectorValues(submitted)
    if (raw && !form) throw new BadRequestException(t('server-ai:Error.ConnectorCredentialValuesNotAccepted'))

    // Only public values have defaults. Preserve the old app payload precedence.
    const defaults: ConnectorAppCredentialPayload = { ...form?.defaultValues }
    for (const field of form?.fields ?? []) {
        if (field.secret || field.type === 'password') {
            delete defaults[field.name]
        } else if (
            existingCredentialData &&
            !Object.hasOwn(raw ?? {}, field.name) &&
            Object.hasOwn(existingCredentialData, field.name)
        ) {
            defaults[field.name] = existingCredentialData[field.name]
        }
    }
    const merged = input.app && !input.values ? { ...raw, ...defaults } : { ...defaults, ...raw }
    const values = applyConnectorSecretFieldPolicy(authMethod, merged, existingCredentialData)
    const missing = (form?.fields ?? [])
        .filter((field) => field.required && isBlankCredential(values?.[field.name]))
        .map((field) => field.name)
    if (missing.length) {
        throw new BadRequestException(
            t('server-ai:Error.ConnectorCredentialValuesRequired', {
                fields: missing.join(', '),
                defaultValue: `Connector credential values are required: ${missing.join(', ')}`
            })
        )
    }
    return raw || Object.keys(values).length ? values : undefined
}

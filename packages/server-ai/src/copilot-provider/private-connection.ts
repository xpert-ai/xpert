import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common'
import { ICopilot, ICopilotProvider, providerCredentialValidationTargetSchema } from '@xpert-ai/contracts'
import type { IAIModelProviderStrategy } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { z } from 'zod'
import { checkProviderCredentials } from '../ai-model/credential-validation/credential-validation'
import { assertProviderEdit } from '../copilot/provider-access'

const safeKey = z
    .string()
    .min(1)
    .refine((key) => !['__proto__', 'constructor', 'prototype'].includes(key))
const scalar = z.union([z.boolean(), z.number().finite(), z.string()])
export const connectionTest = z
    .object({
        revision: z.string().min(1).max(100),
        changes: z.record(safeKey, scalar.nullable()).optional(),
        validationTarget: providerCredentialValidationTargetSchema.optional()
    })
    .strict()
export const connectionUpdate = connectionTest.extend({ connectionName: z.string().trim().min(1).max(100) })
export type ConnectionTest = z.infer<typeof connectionTest>
export type ConnectionUpdate = z.infer<typeof connectionUpdate>

export function invalidSettings() {
    return new BadRequestException(t('server-ai:Error.ProviderCredentialCheckInvalid'))
}

export function privateRevision(provider: ICopilotProvider, connection: ICopilot, expected?: string) {
    assertProviderEdit(connection)
    if (
        connection.visibility !== 'private' ||
        !provider ||
        provider.copilotId !== connection.id ||
        provider.tenantId !== connection.tenantId ||
        provider.organizationId !== connection.organizationId
    ) {
        throw new ForbiddenException(t('server-ai:Error.ProviderAccessDenied'))
    }
    const revision = [connection.updatedAt.getTime(), provider.updatedAt.getTime()].join('.')
    if (expected !== undefined && revision !== expected)
        throw new ConflictException(t('server-ai:Error.ModelDefaultInvalid'))
    return revision
}

// The credential schema has no routing flag. Only reviewed non-routing fields may
// change while reusing a stored key. New plugin fields are protected by default.
function affectsDestination(provider: string, variable: string) {
    return !(provider === 'minimax' && variable === 'group_id')
}

export function privateSettings(provider: ICopilotProvider, strategy: IAIModelProviderStrategy) {
    const revision = privateRevision(provider, provider.copilot)
    const fields = strategy.getProviderSchema().provider_credential_schema?.credential_form_schemas ?? []
    const secrets = new Set(
        fields
            .filter(
                (f) =>
                    f.type === 'secret-input' ||
                    /(?:^key$|api[_-]?key|access[_-]?key|secret|(?:^|[_-])token$|password|credential|authorization)/i.test(
                        f.variable
                    )
            )
            .map((f) => f.variable)
    )
    const variables = new Set(fields.filter((f) => safeKey.safeParse(f.variable).success).map((f) => f.variable))
    const original = provider.credentials ?? {}
    const values: Record<string, z.infer<typeof scalar>> = {}
    const configuredSecrets: string[] = []
    const endpointFields: string[] = []
    for (const key of variables) {
        const value = original[key]
        if (secrets.has(key)) {
            if (typeof value === 'string' && value.trim()) configuredSecrets.push(key)
        } else {
            if (affectsDestination(provider.providerName, key)) endpointFields.push(key)
            if (scalar.safeParse(value).success) values[key] = value
        }
    }
    const settings = { revision, connectionName: provider.copilot.name, values, configuredSecrets, endpointFields }

    async function validate({ changes = {}, validationTarget }: ConnectionTest) {
        const merged: Record<string, unknown> = { ...values }
        for (const key of configuredSecrets) merged[key] = original[key]
        for (const [key, value] of Object.entries(changes)) {
            if (!variables.has(key)) throw invalidSettings()
            if (secrets.has(key) && (typeof value !== 'string' || !value.trim())) throw invalidSettings()
            if (value === null) delete merged[key]
            else merged[key] = value
        }
        if (
            endpointFields.some((key) => merged[key] !== values[key]) &&
            configuredSecrets.some((key) => !Object.prototype.hasOwnProperty.call(changes, key))
        ) {
            throw invalidSettings()
        }
        try {
            // The provider validator expects wire values, including stringified boolean switches.
            for (const field of fields) {
                if (field.type === 'boolean' && typeof merged[field.variable] === 'boolean')
                    merged[field.variable] = String(merged[field.variable])
            }
            return (await checkProviderCredentials(strategy, merged, validationTarget)).credentials
        } catch {
            // Provider errors and discovery results can contain secrets.
            throw invalidSettings()
        }
    }
    return { settings, validate }
}

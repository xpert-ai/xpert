import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common'
import type { ConnectorRuntimeGetInput } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { createHash } from 'node:crypto'
import type { Connector } from './connector.entity'
import { credentialRevision } from './connector-credential-revision'

export class ConnectorCredentialChangedError extends BadRequestException {}

type Expectation = Pick<ConnectorRuntimeGetInput, 'expectedConnectorId' | 'expectedConnectorVersion'>

export function connectorIdentity(binding: Connector) {
    // Reauthorization starts a new attempt even when the account and provider stay the same.
    const revision = [
        binding.id,
        binding.provider,
        binding.authMethodId,
        binding.appIntegrationId,
        binding.connectionAttemptId,
        binding.connectedAt,
        binding.profile?.userId,
        binding.profile?.openId,
        binding.profile?.unionId,
        binding.profile?.email,
        binding.credentialCiphertext ? credentialRevision(binding.credentialCiphertext) : null
    ]
    return {
        connectorId: binding.id,
        connectorVersion: createHash('sha256').update(JSON.stringify(revision)).digest('hex')
    }
}

export function expectsConnector(input: Expectation) {
    return input.expectedConnectorId !== undefined || input.expectedConnectorVersion !== undefined
}

export function bindingChanged() {
    const code = 'connector_binding_changed'
    return Object.assign(
        new ConflictException({
            statusCode: 409,
            code,
            message: t('server-ai:Error.ConnectorBindingChanged', {
                defaultValue: 'The connector binding has changed. Verify the account before continuing.'
            })
        }),
        { code }
    )
}

export function bindingUnhealthy() {
    const code = 'binding_unhealthy'
    const failure = { code, reason: 'configuration', outcomeCertainty: 'not_applied', retryable: false }
    return Object.assign(
        new BadRequestException({
            statusCode: 400,
            ...failure,
            message: t('server-ai:Error.ConnectorBindingUnhealthy', {
                defaultValue: 'This connector is configured but unavailable. Check its credentials and reconnect.'
            })
        }),
        failure
    )
}

export function bindingNotConfigured() {
    const code = 'not_configured'
    return Object.assign(
        new NotFoundException({
            statusCode: 404,
            code,
            message: t('server-ai:Error.ConnectorBindingNotFound', { defaultValue: 'Connector binding was not found' })
        }),
        { code }
    )
}

/** Compare only after authorization. Expectations never select a binding. */
export function assertExpectedConnector(binding: Connector, input: Expectation) {
    if (input.expectedConnectorId !== undefined && input.expectedConnectorId !== binding.id) throw bindingChanged()
    if (binding.status !== 'active' || !binding.credentialCiphertext) throw bindingUnhealthy()
    const identity = connectorIdentity(binding)
    if (input.expectedConnectorVersion !== undefined && input.expectedConnectorVersion !== identity.connectorVersion) {
        throw bindingChanged()
    }
    return identity
}

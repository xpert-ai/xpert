import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { t } from 'i18next'

type Reason =
    | 'invalid_input'
    | 'configuration'
    | 'authentication'
    | 'rejected'
    | 'timeout'
    | 'unavailable'
    | 'operation_failed'
type Outcome = 'applied' | 'unknown' | 'not_applied'
type Stage = 'discovery' | 'credential' | 'dispatch'

// A syntactically valid code can still be a credential. Only expose known literals.
const reasons = new Map<string, Reason>([
    ['INVALID_INPUT', 'invalid_input'],
    ['INVALID_ARGUMENT', 'invalid_input'],
    ['VALIDATION_ERROR', 'invalid_input'],
    ['MAIL_QUERY_INVALID', 'invalid_input'],
    ['MAIL_REFERENCE_INVALID', 'invalid_input'],
    ['MAIL_REFERENCE_STALE', 'invalid_input'],
    ['MAIL_MESSAGE_NOT_FOUND', 'invalid_input'],
    ['MAIL_ATTACHMENT_NOT_FOUND', 'invalid_input'],
    ['MAIL_ATTACHMENT_TOO_LARGE', 'invalid_input'],
    ['MAIL_CONFIRMATION_INVALID', 'invalid_input'],
    ['MAIL_CONFIRMATION_EXPIRED', 'invalid_input'],
    ['INVALID_CONFIGURATION', 'configuration'],
    ['MAIL_CREDENTIAL_INVALID', 'configuration'],
    ['MAIL_TLS_MISMATCH', 'configuration'],
    ['MAIL_TLS_CERTIFICATE_ERROR', 'configuration'],
    ['MAIL_AUTH_FAILED', 'authentication'],
    ['MAIL_SEND_REJECTED', 'rejected'],
    ['MAIL_RECIPIENT_REJECTED', 'rejected'],
    ['MAIL_CONNECTION_TIMEOUT', 'timeout'],
    ['ETIMEDOUT', 'timeout'],
    ['MAIL_CONNECTION_REFUSED', 'unavailable'],
    ['MAIL_CONNECTION_FAILED', 'unavailable'],
    ['MAIL_RUNTIME_UNAVAILABLE', 'unavailable'],
    ['MAIL_DELIVERY_UNKNOWN', 'operation_failed'],
    ['MAIL_SEND_FAILED', 'operation_failed'],
    ['MAIL_IDEMPOTENCY_CONFLICT', 'operation_failed']
])

function details(error: unknown) {
    if (!error || typeof error !== 'object') return {}
    const response = 'response' in error && error.response && typeof error.response === 'object' ? error.response : {}
    const code = 'code' in error ? error.code : 'code' in response ? response.code : undefined
    const reason = 'reason' in error ? error.reason : 'reason' in response ? response.reason : undefined
    const outcome =
        'outcomeCertainty' in error
            ? error.outcomeCertainty
            : 'outcomeCertainty' in response
              ? response.outcomeCertainty
              : undefined
    const retryable = 'retryable' in error ? error.retryable : 'retryable' in response ? response.retryable : undefined
    return { code, reason, outcome, retryable }
}

function safeReason(value: unknown): Reason | undefined {
    switch (value) {
        case 'invalid_input':
        case 'configuration':
        case 'authentication':
        case 'rejected':
        case 'timeout':
        case 'unavailable':
            return value
    }
}

function operationOutcome(stage: Stage, code: string, reason: Reason, reported: unknown): Outcome {
    if (stage !== 'dispatch') return 'not_applied'
    if (reported === 'applied') return 'applied'
    if (reported === 'unknown' || code === 'MAIL_DELIVERY_UNKNOWN' || code === 'MAIL_IDEMPOTENCY_CONFLICT')
        return 'unknown'
    if (reported === 'not_applied') return 'not_applied'
    // A transport failure after dispatch does not prove that a side effect was prevented.
    switch (reason) {
        case 'invalid_input':
        case 'configuration':
        case 'authentication':
        case 'rejected':
            return 'not_applied'
        default:
            return 'unknown'
    }
}

function recoveryMessage(reason: Reason, outcome: Outcome) {
    if (outcome === 'unknown')
        return t('server-ai:Error.ConnectorOperationFailed', {
            defaultValue:
                'The result is unknown. Verify the external result before retrying to avoid duplicate actions.'
        })
    if (outcome === 'applied')
        return t('server-ai:Error.ConnectorOperationApplied', {
            defaultValue: 'The operation was applied. Verify the result and do not repeat the action.'
        })
    switch (reason) {
        case 'invalid_input':
            return t('server-ai:Error.ConnectorOperationInvalidInput', {
                defaultValue:
                    'The operation was not applied. Correct the input or refresh the referenced item before trying again.'
            })
        case 'configuration':
            return t('server-ai:Error.ConnectorOperationConfiguration', {
                defaultValue:
                    'The operation was not applied. Check the connector configuration and reconnect if needed.'
            })
        case 'authentication':
            return t('server-ai:Error.ConnectorOperationAuthentication', {
                defaultValue: 'The operation was not applied. Verify the account and renew its authorization.'
            })
        case 'rejected':
            return t('server-ai:Error.ConnectorOperationRejected', {
                defaultValue:
                    'The provider rejected the operation. Check the destination and permissions before trying again.'
            })
        default:
            return t('server-ai:Error.ConnectorOperationUnavailable', {
                defaultValue: 'The operation was not applied. Check the service availability before trying again.'
            })
    }
}

export function publicOperationError(error: unknown, stage: Stage) {
    const fields = details(error)
    const code = typeof fields.code === 'string' && reasons.has(fields.code) ? fields.code : 'operation_failed'
    const reason =
        reasons.get(code) ??
        safeReason(fields.reason) ??
        (stage === 'credential' ? 'configuration' : 'operation_failed')
    const outcomeCertainty = operationOutcome(stage, code, reason, fields.outcome)
    const retryable =
        outcomeCertainty === 'not_applied' &&
        fields.retryable === true &&
        (reason === 'timeout' || reason === 'unavailable')
    return Object.assign(new Error(recoveryMessage(reason, outcomeCertainty)), {
        code,
        reason,
        outcomeCertainty,
        retryable
    })
}

export function invocationErrorCode(error: unknown) {
    const { code } = details(error)
    if (
        typeof code === 'string' &&
        (reasons.has(code) ||
            code === 'connector_binding_changed' ||
            code === 'binding_unhealthy' ||
            code === 'not_configured')
    )
        return code
    if (error instanceof ForbiddenException) return 'access_denied'
    if (error instanceof NotFoundException) return 'not_found'
    if (error instanceof BadRequestException) return 'invalid_request'
    return 'operation_failed'
}

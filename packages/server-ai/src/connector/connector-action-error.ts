import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common'
import type {
    ConnectorActionErrorFields,
    ConnectorActionErrorOutcome,
    ConnectorActionErrorReason
} from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'

type Stage = 'discovery' | 'credential' | 'dispatch'

const standardReasons = new Map<string, ConnectorActionErrorReason>([
    ['INVALID_INPUT', 'invalid_input'],
    ['INVALID_ARGUMENT', 'invalid_input'],
    ['VALIDATION_ERROR', 'invalid_input'],
    ['INVALID_CONFIGURATION', 'configuration'],
    ['ETIMEDOUT', 'timeout']
])

function safeReason(value: unknown): ConnectorActionErrorReason | undefined {
    switch (value) {
        case 'invalid_input':
        case 'configuration':
        case 'authentication':
        case 'rejected':
        case 'timeout':
        case 'unavailable':
        case 'operation_failed':
            return value
    }
}

// Provider errors are untrusted. Do not run getters or copy arbitrary diagnostics.
function field(error: unknown, name: keyof ConnectorActionErrorFields | 'response'): unknown {
    if (!error || typeof error !== 'object') return undefined
    try {
        return Object.getOwnPropertyDescriptor(error, name)?.value
    } catch {
        return undefined
    }
}

function errorFields(error: unknown) {
    const code = field(error, 'code')
    const declared = safeReason(field(error, 'reason'))
    const reason = declared ?? (typeof code === 'string' ? standardReasons.get(code) : undefined)
    const outcome = field(error, 'outcomeCertainty')
    const outcomeCertainty: ConnectorActionErrorOutcome | undefined =
        outcome === 'unknown' || (reason && (outcome === 'applied' || outcome === 'not_applied')) ? outcome : undefined
    return {
        declared,
        code: reason && typeof code === 'string' && /^[A-Z][A-Z0-9_]{2,63}$/.test(code) ? code : undefined,
        reason,
        outcomeCertainty,
        retryable: !!reason && field(error, 'retryable') === true
    }
}

function details(error: unknown): ConnectorActionErrorFields {
    // A reason may authorize a public code only from the same object.
    const outer = errorFields(error)
    const inner = errorFields(field(error, 'response'))
    const fields = outer.declared || (!inner.declared && outer.reason) ? outer : inner
    if (outer.outcomeCertainty === 'unknown' || inner.outcomeCertainty === 'unknown')
        return { ...fields, outcomeCertainty: 'unknown' }
    return fields
}

function actionOutcome(
    stage: Stage,
    reason: ConnectorActionErrorReason,
    reported?: ConnectorActionErrorOutcome
): ConnectorActionErrorOutcome {
    if (reported) return reported
    if (stage !== 'dispatch') return 'not_applied'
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

function recoveryMessage(reason: ConnectorActionErrorReason, outcome: ConnectorActionErrorOutcome) {
    if (outcome === 'unknown')
        return t('server-ai:Error.ConnectorActionFailed', {
            defaultValue:
                'The result is unknown. Verify the external result before retrying to avoid duplicate actions.'
        })
    if (outcome === 'applied')
        return t('server-ai:Error.ConnectorActionApplied', {
            defaultValue: 'The action was applied. Verify the result and do not repeat it.'
        })
    switch (reason) {
        case 'invalid_input':
            return t('server-ai:Error.ConnectorActionInvalidInput', {
                defaultValue:
                    'The action was not applied. Correct the input or refresh the referenced item before trying again.'
            })
        case 'configuration':
            return t('server-ai:Error.ConnectorActionConfiguration', {
                defaultValue: 'The action was not applied. Check the connector configuration and reconnect if needed.'
            })
        case 'authentication':
            return t('server-ai:Error.ConnectorActionAuthentication', {
                defaultValue: 'The action was not applied. Verify the account and renew its authorization.'
            })
        case 'rejected':
            return t('server-ai:Error.ConnectorActionRejected', {
                defaultValue:
                    'The provider rejected the action. Check the destination and permissions before trying again.'
            })
        default:
            return t('server-ai:Error.ConnectorActionUnavailable', {
                defaultValue: 'The action was not applied. Check the service availability before trying again.'
            })
    }
}

export function publicActionError(error: unknown, stage: Stage) {
    const fields = details(error)
    const code = fields.code ?? 'operation_failed'
    const reason = fields.reason ?? (stage === 'credential' ? 'configuration' : 'operation_failed')
    const outcomeCertainty = actionOutcome(stage, reason, fields.outcomeCertainty)
    const retryable = outcomeCertainty === 'not_applied' && fields.retryable === true
    return Object.assign(new Error(recoveryMessage(reason, outcomeCertainty)), {
        code,
        reason,
        outcomeCertainty,
        retryable
    })
}

export function actionErrorCode(error: unknown) {
    const hostCode = field(error, 'code') ?? field(field(error, 'response'), 'code')
    if (hostCode === 'connector_binding_changed' || hostCode === 'binding_unhealthy' || hostCode === 'not_configured')
        return hostCode
    const { code } = details(error)
    if (code) return code
    if (error instanceof ForbiddenException) return 'access_denied'
    if (error instanceof NotFoundException) return 'not_found'
    if (error instanceof BadRequestException) return 'invalid_request'
    return 'operation_failed'
}

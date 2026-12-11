// Recovery reads only the authorized original workspace. It never starts a process or accepts work.
import { createHash } from 'node:crypto'
import {
    agentOutputDeliverySchema,
    AGENT_TASK_REPORT_MAX_BYTES,
    type AgentDeliveryRecovery,
    type AgentExecutionRunner,
    type AgentInvocationResult,
    type AgentInvocation,
    type AgentRuntimeDeliveryRecovery
} from '@xpert-ai/plugin-sdk'
import type { AgentOutputDeliveryCapabilities } from '@xpert-ai/contracts'
import { AgentInvocationError } from './invocation-errors'

export function hasPendingInvocationDelivery(invocation: AgentInvocation): boolean {
    const delivery = invocation.request.input.delivery
    return Boolean(
        invocation.result &&
        delivery &&
        ((delivery.reportPath && invocation.result.report?.status !== 'completed') ||
            (delivery.mode !== 'none' && invocation.result.export?.status !== 'completed'))
    )
}

export async function recoverInvocationDelivery(
    invocation: AgentInvocation,
    runner: AgentExecutionRunner,
    input: AgentDeliveryRecovery
): Promise<AgentInvocationResult> {
    const receipt = invocation.handle?.runner
    if (!receipt || !invocation.result) throw new AgentInvocationError('DeliveryRecoveryUnavailable')
    const delivery = validatedDeliveryRecovery(invocation, input)
    if (invocation.result.report?.status !== 'completed' && delivery.reportPath && !runner.readTaskReportFile)
        throw new AgentInvocationError('DeliveryRecoveryUnavailable')
    const result = structuredClone(invocation.result)
    result.deliveryHistory = [
        ...(result.deliveryHistory ?? []),
        { at: new Date().toISOString(), report: result.report, export: result.export }
    ]
    if (result.report?.status !== 'completed' && delivery.reportPath) {
        try {
            const report = await runner.readTaskReportFile(receipt, delivery.reportPath)
            const code = !report.text.trim()
                ? 'report_empty'
                : Buffer.byteLength(report.text) > AGENT_TASK_REPORT_MAX_BYTES
                  ? 'report_too_large'
                  : undefined
            result.text = code ? '' : report.text
            result.report = code
                ? { status: 'failed', path: delivery.reportPath, code }
                : {
                      status: 'completed',
                      path: delivery.reportPath,
                      sha256: createHash('sha256').update(report.text).digest('hex')
                  }
        } catch {
            result.report = { status: 'failed', path: delivery.reportPath, code: 'report_unavailable' }
        }
    }
    if (delivery.mode !== 'none' && result.export?.status !== 'completed') {
        const selection = delivery.paths ?? input.paths ?? []
        const paths = [...new Set([...selection, ...(delivery.reportPath ? [delivery.reportPath] : [])])]
        if (!paths.length)
            result.export = { mode: delivery.mode, status: 'failed', error: 'delivery_selection_required' }
        else
            try {
                const artifacts = await runner.collectArtifacts(receipt, { mode: delivery.mode, paths })
                if (!artifacts.length) throw new AgentInvocationError('MissingResult')
                result.artifacts = artifacts
                result.export = { mode: delivery.mode, status: 'completed' }
            } catch {
                result.export = { mode: delivery.mode, status: 'failed', error: 'artifact_collection_failed' }
            }
    }
    return result
}

export type ProviderDeliveryRecovery = (
    request: AgentRuntimeDeliveryRecovery
) => Promise<Pick<AgentInvocationResult, 'text' | 'report' | 'export' | 'artifacts'>>

/**
 * Recollect output through a Provider that has no Runner receipt. The Provider only reports what it
 * found: the host re-derives statuses from the pinned delivery and rejects anything outside it.
 */
export async function recoverInvocationDeliveryWithProvider(
    invocation: AgentInvocation,
    capabilities: AgentOutputDeliveryCapabilities,
    recover: ProviderDeliveryRecovery,
    input: AgentDeliveryRecovery
): Promise<AgentInvocationResult> {
    if (!invocation.result) throw new AgentInvocationError('DeliveryRecoveryUnavailable')
    const delivery = validatedDeliveryRecovery(invocation, input)
    const previous = invocation.result
    const reportPending = Boolean(delivery.reportPath) && previous.report?.status !== 'completed'
    const exportPending = delivery.mode !== 'none' && previous.export?.status !== 'completed'
    if (
        (reportPending && !capabilities.report) ||
        (exportPending && !capabilities.modes.includes(delivery.mode as never))
    )
        throw new AgentInvocationError('DeliveryRecoveryUnavailable')
    const selection = delivery.mode === 'none' ? [] : (delivery.paths ?? input.paths ?? [])
    const result = structuredClone(previous)
    result.deliveryHistory = [
        ...(previous.deliveryHistory ?? []),
        { at: new Date().toISOString(), report: previous.report, export: previous.export }
    ]
    const collectsExport = exportPending && selection.length > 0
    if (exportPending && !collectsExport)
        result.export = { mode: delivery.mode, status: 'failed', error: 'delivery_selection_required' }
    if (!reportPending && !collectsExport) return result
    let recovered: Awaited<ReturnType<ProviderDeliveryRecovery>> | undefined
    try {
        recovered = await recover({
            delivery,
            result: structuredClone(previous),
            paths: collectsExport ? [...selection] : undefined
        })
    } catch (error) {
        if (error instanceof AgentInvocationError) throw error
    }
    if (reportPending) {
        const report = recovered?.report
        const completed = report?.status === 'completed' ? report : undefined
        const code = completed
            ? reportFailure(recovered.text, completed.sha256)
            : report?.status === 'failed' && REPORT_FAILURES.has(report.code)
              ? report.code
              : 'report_unavailable'
        result.report = code
            ? { status: 'failed', path: delivery.reportPath, code }
            : { status: 'completed', path: delivery.reportPath, sha256: completed.sha256 }
        result.text = code ? '' : recovered.text
    }
    if (collectsExport) {
        // Artifacts may only describe the pinned selection and its report.
        const allowed = new Set([...selection, ...(delivery.reportPath ? [delivery.reportPath] : [])])
        const artifacts = recovered?.artifacts
        const valid =
            recovered?.export?.mode === delivery.mode &&
            recovered.export.status === 'completed' &&
            Boolean(artifacts?.length) &&
            artifacts.every((artifact) => artifact.id && (artifact.paths ?? []).every((path) => allowed.has(path)))
        if (valid) result.artifacts = artifacts
        result.export = valid
            ? { mode: delivery.mode, status: 'completed' }
            : { mode: delivery.mode, status: 'failed', error: exportFailure(recovered) }
    }
    return result
}

const REPORT_FAILURES = new Set(['report_unavailable', 'report_empty', 'report_too_large'])
// Providers report stable diagnostic codes, optionally with the affected relative path; free text is dropped.
const SAFE_EXPORT_ERROR = /^[a-z][a-z0-9_]{2,63}(?::[^\s\u0000-\u001f]{1,256})?$/

function exportFailure(recovered?: { export?: { status?: string; error?: string } }) {
    const error = recovered?.export?.status === 'failed' ? recovered.export.error : undefined
    return error && SAFE_EXPORT_ERROR.test(error) ? error : 'artifact_collection_failed'
}

function reportFailure(text: string, sha256: string) {
    if (!text.trim()) return 'report_empty'
    if (Buffer.byteLength(text) > AGENT_TASK_REPORT_MAX_BYTES) return 'report_too_large'
    // The digest binds the report to the text that becomes the invocation result.
    if (createHash('sha256').update(text).digest('hex') !== sha256) return 'report_unavailable'
}

export function validatedDeliveryRecovery(invocation: AgentInvocation, input: AgentDeliveryRecovery) {
    const delivery = agentOutputDeliverySchema.parse(invocation.request.input.delivery ?? { mode: 'none' })
    if (delivery.mode === 'none' && input.paths) throw new AgentInvocationError('InvalidRequest')
    if (
        delivery.mode !== 'none' &&
        delivery.paths &&
        input.paths &&
        (delivery.paths.length !== input.paths.length || delivery.paths.some((path) => !input.paths.includes(path)))
    )
        throw new AgentInvocationError('InvalidRequest')
    return delivery
}

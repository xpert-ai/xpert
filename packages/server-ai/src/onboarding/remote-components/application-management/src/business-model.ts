import type { OrganizationApplicationSettings } from '@xpert-ai/contracts'
import { action } from './gateway'
export type OrganizationSettings = OrganizationApplicationSettings
export type BootstrapSelection = {
    integrationId: string
    workspaceId: string
    dataSourceId: string
    mode: string
    userIds: string[]
    revision: number
}
export type BootstrapPlan = {
    state: 'create' | 'resume' | 'reuse' | 'conflict'
    modelLabel: string
    differences: string[]
    receipt: string
}
export type OrganizationModelStep =
    | { step: 'bootstrap-workspaces'; integrationId: string }
    | { step: 'bootstrap-sources'; integrationId: string; workspaceId: string }
    | ({ step: 'bootstrap-plan' } & BootstrapSelection)
    | ({ step: 'bootstrap-apply'; receipt: string } & BootstrapSelection)
    | { step: 'connections' }
    | { step: 'models'; integrationId: string }
    | { step: 'preview'; integrationId: string; modelId: string; revision: number }
    | { step: 'confirm'; integrationId: string; modelId: string; revision: number; receipt: string }

export type OrganizationModelChoice = { id: string; label: string }
export interface OrganizationModelPreview {
    receipt: string
    queries: Array<{
        key: string
        rowCount: number
        fields: Array<{ id: string; label: string }>
        sample: Array<Record<string, string | number | boolean | null>>
    }>
}
export type OrganizationModelResult =
    | { choices: OrganizationModelChoice[]; actorId?: string }
    | { plan: BootstrapPlan }
    | { model: OrganizationModelChoice }
    | OrganizationModelPreview
    | { queries: OrganizationSettings['queries'] }

function valid(result: unknown): result is OrganizationModelResult {
    if (!result || typeof result !== 'object') return false
    if ('choices' in result) return Array.isArray(result.choices)
    if ('queries' in result)
        return 'receipt' in result
            ? Array.isArray(result.queries) && typeof result.receipt === 'string'
            : !!result.queries && typeof result.queries === 'object' && !Array.isArray(result.queries)
    if ('plan' in result) return !!result.plan && typeof result.plan === 'object' && 'receipt' in result.plan
    return 'model' in result && !!result.model && typeof result.model === 'object' && 'id' in result.model
}
export async function requestModel(pluginName: string, appName: string, op: OrganizationModelStep) {
    const result = await action('model-setup', { pluginName, appName, installationScope: 'organization', ...op })
    if (!valid(result)) throw new Error()
    return result
}

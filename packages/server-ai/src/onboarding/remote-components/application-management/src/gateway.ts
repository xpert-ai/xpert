import type { ApplicationPrimaryHint } from '../../../../plugin-resource/application/application-primary-hint'
import type { ApplicationOverview } from '../../../../../../../libs/utils/application-directory'
import { request } from '@xpert-ai/plugin-sdk/remote-component'
import type {
    OrganizationApplicationOnboardingProgress,
    PluginApplicationCatalogItem,
    SetupApplicationAvailability,
    PluginApplicationDetail,
    OrganizationApplicationSetupForm,
    ApplicationNotificationForm,
    PluginApplicationStatusSummary
} from '@xpert-ai/contracts'

export type CardItem = {
    application: Pick<
        PluginApplicationCatalogItem['application'],
        'id' | 'displayName' | 'pluginName' | 'appName' | 'description' | 'icon' | 'scope'
    > & { config: Pick<PluginApplicationCatalogItem['application']['config'], 'scope' | 'presentation'> }
    marketplace?: PluginApplicationCatalogItem['marketplace']
    status?: PluginApplicationStatusSummary
    availability: SetupApplicationAvailability
    errorMessage?: string
    assistantCount?: number
    assistantTitles?: PluginApplicationDetail['composition'][number]['title'][]
    imageRevision?: string | null
    hasCover?: boolean
    assistantAvatars?: (string | null)[]
    dependenciesMissing?: boolean
}
export type Catalog = {
    items: CardItem[]
    summary?: { organization: string; progress: OrganizationApplicationOnboardingProgress }
}
function isCatalog(data: unknown): data is Catalog {
    return (
        !!data &&
        typeof data === 'object' &&
        'items' in data &&
        Array.isArray(data.items) &&
        data.items.every(
            (item) =>
                typeof item?.application?.id === 'string' &&
                !!item.application.config &&
                typeof item.availability === 'string'
        )
    )
}
export async function catalog() {
    const result = await request('requestData')
    if (!isCatalog(result)) throw new Error()
    return result
}

export type ViewDetail = PluginApplicationDetail & {
    providerIcons?: Record<string, string>
    primaryDefaultHint?: ApplicationPrimaryHint
}

function detail(value: unknown): value is ViewDetail {
    return (
        !!value &&
        typeof value === 'object' &&
        'application' in value &&
        'preflight' in value &&
        'status' in value &&
        'composition' in value &&
        Array.isArray(value.composition)
    )
}
function progress(value: unknown): value is OrganizationApplicationOnboardingProgress {
    return (
        !!value &&
        typeof value === 'object' &&
        'revision' in value &&
        typeof value.revision === 'number' &&
        'selectedApplications' in value &&
        Array.isArray(value.selectedApplications)
    )
}
function settings(value: unknown): value is OrganizationApplicationSetupForm {
    return !!value && typeof value === 'object' && 'settings' in value && 'users' in value && Array.isArray(value.users)
}
function notifications(value: unknown): value is ApplicationNotificationForm {
    return (
        !!value &&
        typeof value === 'object' &&
        'settings' in value &&
        'channels' in value &&
        Array.isArray(value.channels)
    )
}
function status(value: unknown): value is PluginApplicationStatusSummary {
    return (
        !!value &&
        typeof value === 'object' &&
        'status' in value &&
        typeof value.status === 'string' &&
        'appId' in value
    )
}
function installation(value: unknown): value is { success: boolean; restartRequired?: boolean } {
    return !!value && typeof value === 'object' && 'success' in value && value.success === true
}
export async function action(actionKey: string, input: object) {
    const response = await request('executeAction', { actionKey, input })
    if (!response || typeof response !== 'object' || !('success' in response) || !response.success) throw new Error()
    const value = 'data' in response ? response.data : null
    return value
}
async function read<T>(key: string, input: object, validate: (value: unknown) => value is T): Promise<T> {
    const value = await action(key, input)
    if (!validate(value)) throw new Error()
    return value
}
type DiscoveryItem = Pick<ApplicationOverview, 'application' | 'composition' | 'canUpdate'> & {
    status: ApplicationOverview['status'] & Pick<PluginApplicationStatusSummary, 'xpertId'>
    hasSettings: boolean
}
function isDiscoveryItem(value: unknown): value is DiscoveryItem {
    return hasOverviewFields(value) && 'hasSettings' in value && typeof value.hasSettings === 'boolean'
}

export const api = {
    overview: (input: object) => read('overview', input, isDiscoveryItem),
    detail: (input: object) => read('detail', input, detail),
    progress: (input: object) => read('progress', input, progress),
    settings: (input: object) => read('settings', input, settings),
    notifications: (input: object) => read('notifications', input, notifications),
    initialize: (input: object, sharing?: object) =>
        sharing
            ? read('initialize-with-sharing', { initialization: input, sharing }, status)
            : read('initialize', input, status),
    install: (input: object) => read('ensure-plugin', input, installation)
}
export function command(
    commandKey:
        | 'detail'
        | 'changed'
        | 'open'
        | 'finished'
        | 'restart'
        | 'models'
        | 'integrations'
        | 'advanced'
        | 'count'
        | 'busy',
    input: object = {}
) {
    return request('invokeClientCommand', { commandKey, payload: input })
}
export function signalHost(key: Parameters<typeof command>[0], input: object = {}) {
    void command(key, input).catch(() => undefined)
}
export function isConflict(error: unknown) {
    return error instanceof Error && error.message === 'conflict'
}

function hasOverviewFields(
    value: unknown
): value is Pick<ApplicationOverview, 'application' | 'status' | 'composition'> {
    return (
        !!value &&
        typeof value === 'object' &&
        'application' in value &&
        'composition' in value &&
        Array.isArray(value.composition) &&
        'status' in value &&
        status(value.status)
    )
}
function isOverview(value: unknown): value is ApplicationOverview {
    return hasOverviewFields(value) && 'canOpen' in value && 'canEditSettings' in value
}
export async function overview() {
    const result = await request('requestData')
    if (!result || typeof result !== 'object' || !('item' in result) || !isOverview(result.item)) throw new Error()
    return result.item
}

import { BadRequestException } from '@nestjs/common'
import type {
    IPluginApplicationInstallation,
    PluginApplicationSystemIntegrationOption as Option,
    PluginApplicationSystemIntegrationRequirement as Requirement,
    PluginApplicationSystemIntegrationSelection as Selection
} from '@xpert-ai/contracts'
import { t } from 'i18next'

type Installation = Pick<IPluginApplicationInstallation, 'resourceRefs'>
type ErrorCode = 'system_integration_required' | 'system_integration_unavailable'
const prefix = 'system-integration:'

export function systemIntegrationError(key: string, code: ErrorCode) {
    return new BadRequestException({
        code,
        key,
        message: t('server-ai:Error.ApplicationSystemIntegrationRequired', { integrationKey: key })
    })
}

export function matchesBinding(option: Option, selection: Selection) {
    return option.kind === 'integration'
        ? selection.kind === 'integration' && option.integrationId === selection.integrationId
        : selection.kind === 'document-transformer' &&
              option.transformerType === selection.transformerType &&
              option.transformerIntegration === selection.transformerIntegration
}

function bindingKeys(key: string) {
    const base = prefix + key
    return { base, type: base + ':transformer', connection: base + ':integration' }
}

export function readBinding(key: string, refs?: Installation['resourceRefs']): Selection | undefined {
    const { base, type, connection } = bindingKeys(key)
    const integrationId = refs?.[base]
    if (integrationId) return { kind: 'integration', integrationId }
    const transformerType = refs?.[type]
    const transformerIntegration = refs?.[connection]
    if (transformerType && transformerIntegration)
        return { kind: 'document-transformer', transformerType, transformerIntegration }
}

export function hasBinding(key: string, refs?: Installation['resourceRefs']) {
    return !!refs && Object.values(bindingKeys(key)).some((name) => Object.prototype.hasOwnProperty.call(refs, name))
}

export function missingBindingCode(key: string, installation?: Installation | null): ErrorCode {
    return hasBinding(key, installation?.resourceRefs)
        ? 'system_integration_unavailable'
        : 'system_integration_required'
}

export function selectSystemIntegrations(
    requirements: Requirement[] = [],
    input: Record<string, Selection> = {},
    installation?: Installation | null
) {
    const refs: Record<string, string> = {}
    for (const key of Object.keys(input))
        if (!requirements.some((item) => item.key === key))
            throw systemIntegrationError(key, 'system_integration_unavailable')
    for (const { key, kind, options, selected, optional } of requirements) {
        const selection = Object.prototype.hasOwnProperty.call(input, key) ? input[key] : selected
        if (!selection) {
            if (optional) continue
            throw systemIntegrationError(key, missingBindingCode(key, installation))
        }
        if (kind !== selection.kind || !options.some((option) => matchesBinding(option, selection)))
            throw systemIntegrationError(key, 'system_integration_unavailable')
        const { base, type, connection } = bindingKeys(key)
        if (selection.kind === 'integration') refs[base] = selection.integrationId
        else {
            refs[type] = selection.transformerType
            refs[connection] = selection.transformerIntegration
        }
    }
    return refs
}

/** Replace only this managed namespace, retaining all other installation receipts. */
export function withSystemIntegrations(installation: Installation, bindings: Record<string, string>) {
    return {
        ...Object.fromEntries(
            Object.entries(installation.resourceRefs ?? {}).filter(([key]) => !key.startsWith(prefix))
        ),
        ...bindings
    }
}

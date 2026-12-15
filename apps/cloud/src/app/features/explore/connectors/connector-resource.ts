import { resolveI18nText, type LanguagesEnum } from '@cloud/app/@core'
import type { ConnectorStrategyDefinition } from '@xpert-ai/plugin-sdk/connector'
import type { ResourceRow } from '../directory/resources'

export function connectorResource(definition: ConnectorStrategyDefinition, language: LanguagesEnum | undefined) {
  return {
    key: 'connector-' + definition.provider,
    kind: 'connectors',
    title: resolveI18nText(definition.label, language) || definition.provider,
    description: resolveI18nText(definition.description, language) || '',
    icon: definition.icon,
    fallback: 'huge-plug'
  } satisfies Omit<ResourceRow, 'action' | 'run'>
}

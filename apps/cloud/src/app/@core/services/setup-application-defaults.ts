import { integrationSelections } from '@cloud/app/@shared/applications/app-system-integrations.util'
import type { PluginApplicationDetail, PluginApplicationInitializeInput } from '@xpert-ai/contracts'
import {
  applicationToolsetsSelected,
  reconcileApplicationToolsets
} from '@cloud/app/@shared/applications/app-toolsets.util'

/** Only server-authorized defaults can skip the existing configuration form. */
export function applicationSetupDefaults(
  detail: PluginApplicationDetail,
  operationId: string
): PluginApplicationInitializeInput | null {
  const { application, preflight } = detail
  const integrations = preflight.systemIntegrationRequirements ?? []
  const requirements = preflight.modelRequirements ?? {}
  const primary = preflight.primaryModels.find((item) => item.id === preflight.defaultPrimaryModelId)
  const embedding =
    preflight.embeddingModels.find((item) => item.id === preflight.defaultEmbeddingModelId) ??
    preflight.embeddingModels[0]
  const vision =
    preflight.visionModels.find((item) => item.id === preflight.defaultVisionModelId) ?? preflight.visionModels[0]
  const speech = preflight.speechToTextModels?.[0]
  const toolsets = reconcileApplicationToolsets(preflight.toolsetRequirements ?? [], [])
  if (
    application.scope !== 'organization' ||
    !preflight.canInitialize ||
    integrations.some((item) => !item.selected && (!item.optional || item.options.length > 0)) ||
    application.config.organizationSetup?.length ||
    application.config.notifications ||
    (requirements.primary && !primary) ||
    (requirements.embedding && !embedding) ||
    (requirements.vision && !vision) ||
    (requirements.speechToText && !speech) ||
    !applicationToolsetsSelected(preflight.toolsetRequirements ?? [], toolsets)
  )
    return null
  return {
    pluginName: application.pluginName,
    appName: application.appName,
    installationScope: 'organization',
    primaryModelId: primary?.id,
    embeddingModelId: embedding?.id,
    visionModelId: vision?.id,
    speechToTextModelId: speech?.id,
    ...(integrations.length ? { systemIntegrations: integrationSelections(integrations) } : {}),
    toolsets,
    operationId
  }
}

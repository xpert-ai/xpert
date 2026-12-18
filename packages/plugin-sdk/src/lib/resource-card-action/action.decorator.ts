import { definePluginRegistration } from '../core/provider-registration'

export const RESOURCE_CARD_ACTION_PROVIDER = 'XPERT_RESOURCE_CARD_ACTION_PROVIDER'
export const ResourceCardActionProvider = definePluginRegistration(
  RESOURCE_CARD_ACTION_PROVIDER,
  'resource card action provider'
)

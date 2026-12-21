import { BadRequestException, ForbiddenException } from '@nestjs/common'
import type { PluginApplicationPreflight } from '@xpert-ai/contracts'
import { t } from 'i18next'

export function assertApplicationPreflight(preflight: PluginApplicationPreflight) {
    // Selection validation includes the failing requirement key and distinguishes a stale binding.
    if (preflight.reason === 'system_integration_required') return
    if (!preflight.supported) {
        throw new BadRequestException(preflight.reason ?? 'scope_not_supported')
    }
    if (!preflight.canInitialize) {
        if (preflight.reason === 'primary_model_required') {
            throw new BadRequestException(t('server-ai:Error.ApplicationPrimaryModelRequired'))
        }
        if (preflight.reason === 'speech_to_text_model_required') {
            throw new BadRequestException(t('server-ai:Error.ApplicationSpeechModelRequired'))
        }
        if (preflight.reason === 'toolset_provider_required') {
            throw new BadRequestException(
                t('server-ai:Error.ApplicationToolsetProviderRequired', {
                    defaultValue: 'Install the required tool provider plugins before enabling the application.'
                })
            )
        }
        if (preflight.reason === 'toolset_configuration_required') {
            throw new BadRequestException(
                t('server-ai:Error.ApplicationToolsetConfigurationRequired', {
                    defaultValue: 'Configure the required toolsets before enabling the application.'
                })
            )
        }
        if (preflight.reason === 'connector_provider_required')
            throw new BadRequestException(t('server-ai:Error.ApplicationConnectorProviderRequired'))
        if (preflight.reason === 'connector_configuration_required')
            throw new BadRequestException(t('server-ai:Error.ApplicationConnectorConfigurationRequired'))
        if (preflight.reason === 'role_required') {
            throw new ForbiddenException(preflight.reason)
        }
        throw new BadRequestException(preflight.reason ?? 'application_preflight_failed')
    }
}

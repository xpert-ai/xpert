import { applyDecorators, Injectable, SetMetadata } from '@nestjs/common'
import { DiscoveryService, Reflector } from '@nestjs/core'
import type {
  ProjectConfigurationForm,
  ProjectConfigurationUpdate,
  ProjectConfigurationValues
} from '@xpert-ai/contracts'
import type { ProjectConfigurationScope } from '../runtime/capabilities/project-configuration'
import { BaseStrategyRegistry } from '../strategy'
import { STRATEGY_META_KEY } from '../types'

/** Project-type business rules under the host's authenticated project scope. */
export interface IProjectConfigurationProvider {
  /** Projects editable values and available choices without mutating stored configuration. */
  form(
    scope: ProjectConfigurationScope,
    stored: ProjectConfigurationValues,
    draft?: ProjectConfigurationValues
  ): Promise<Pick<ProjectConfigurationForm, 'formValues' | 'options' | 'requests'>>
  /** Returns canonical values after validating current authorization and any confirmation. */
  validate(scope: ProjectConfigurationScope, input: ProjectConfigurationUpdate): Promise<ProjectConfigurationValues>
  /** Idempotent continuation of a persisted confirmation under current authorization. */
  continue(scope: ProjectConfigurationScope, confirmationId: string, values: ProjectConfigurationValues): Promise<void>
}
export const PROJECT_CONFIGURATION_RULES_PROVIDER = 'PROJECT_CONFIGURATION_RULES_PROVIDER'
export const ProjectConfigurationProvider = (key: string) =>
  applyDecorators(
    SetMetadata(PROJECT_CONFIGURATION_RULES_PROVIDER, key),
    SetMetadata(STRATEGY_META_KEY, PROJECT_CONFIGURATION_RULES_PROVIDER)
  )

@Injectable()
export class ProjectConfigurationProviderRegistry extends BaseStrategyRegistry<IProjectConfigurationProvider> {
  constructor(discovery: DiscoveryService, reflector: Reflector) {
    super(PROJECT_CONFIGURATION_RULES_PROVIDER, discovery, reflector)
  }
}

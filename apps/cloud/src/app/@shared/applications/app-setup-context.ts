import { InjectionToken } from '@angular/core'
import type { PluginApplicationStatusSummary } from '@xpert-ai/contracts'

/** A setup dialog keeps the caller's application identity and completion destination. */
export interface ApplicationSetupContext {
  pluginName: string
  appName: string
  operationId?: string
  close: (status?: PluginApplicationStatusSummary) => void
}

export const APPLICATION_SETUP_CONTEXT = new InjectionToken<ApplicationSetupContext>('Application setup context')

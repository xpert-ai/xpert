import { InjectionToken } from '@angular/core'
import type { OnboardingApplicationIdentity } from '@xpert-ai/contracts'

/** The entry flow owns progress and navigation; the shared application UI owns configuration. */
export interface ApplicationSetupNavigation {
  current(): OnboardingApplicationIdentity | null
  busy(): boolean
  completed(): boolean
  select(application: OnboardingApplicationIdentity): Promise<void>
  finish(applications: OnboardingApplicationIdentity[]): Promise<void>
  defer(): Promise<void>
}

export const APPLICATION_SETUP_NAVIGATION = new InjectionToken<ApplicationSetupNavigation>(
  'Application setup navigation'
)

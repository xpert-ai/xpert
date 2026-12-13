import { InjectionToken, signal, type Signal } from '@angular/core'

/** The surrounding layout may already provide the project directory. */
export const PROJECT_LIST_LINK = new InjectionToken<Signal<string | null>>('Project list link', {
  factory: () => signal('/project')
})

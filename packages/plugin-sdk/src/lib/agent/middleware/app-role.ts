import type { XpertResolvedAppRole } from '@xpert-ai/contracts'
import { createRuntimeCapability } from '../../core/runtime-capability'

/** Read-only access to the current Assistant's appointment within the bound provider. */
export interface AppRoleRuntimeApi {
  /** Unavailable, expired or replaced appointments confer no authority. */
  resolve(appName: string): Promise<XpertResolvedAppRole | null>
}

/** Provider-local capability. It never conveys a human account's permissions. */
export const AppRoleRuntimeCapability = createRuntimeCapability<AppRoleRuntimeApi>('xpert.app-role')

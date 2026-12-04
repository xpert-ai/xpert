import type { IPluginConfig } from '@xpert-ai/server-common'

/** Account storage admission is independent of runtime memory, temporary disk and authorization. */
export function readStorageQuotaConfig(env: NodeJS.ProcessEnv): NonNullable<IPluginConfig['storageQuotaOptions']> {
  const mode = env.XPERT_STORAGE_QUOTA_MODE?.trim() || 'observe'
  if (mode !== 'observe' && mode !== 'enforce')
    throw new Error('Invalid XPERT_STORAGE_QUOTA_MODE: expected observe or enforce')
  return { mode }
}

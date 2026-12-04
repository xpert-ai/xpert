import { getConfig } from '@xpert-ai/server-config'

/** Read live bootstrap overrides; an Agent cannot change the platform's quota policy. */
export function enforcesStorageQuota(): boolean {
    return getConfig().storageQuotaOptions?.mode === 'enforce'
}

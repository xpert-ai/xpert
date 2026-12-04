import { readStorageQuotaConfig } from './storage-quota-config'

describe('storage quota configuration', () => {
  it('defaults to observation and accepts explicit enforcement', () => {
    expect(readStorageQuotaConfig({})).toEqual({ mode: 'observe' })
    expect(readStorageQuotaConfig({ XPERT_STORAGE_QUOTA_MODE: ' enforce ' })).toEqual({ mode: 'enforce' })
  })
  it('rejects misspelled modes instead of silently changing policy', () => {
    expect(() => readStorageQuotaConfig({ XPERT_STORAGE_QUOTA_MODE: 'disabled' })).toThrow('XPERT_STORAGE_QUOTA_MODE')
  })
})

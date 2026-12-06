import { getConfig } from '@xpert-ai/server-config'
import { enforcesStorageQuota } from './storage-quota-policy'

jest.mock('@xpert-ai/server-config', () => ({ getConfig: jest.fn() }))
describe('live storage quota policy', () => {
    it('defaults to observation and respects bootstrap changes on subsequent calls', () => {
        jest.mocked(getConfig).mockReturnValue({} as ReturnType<typeof getConfig>)
        expect(enforcesStorageQuota()).toBe(false)
        jest.mocked(getConfig).mockReturnValue({ storageQuotaOptions: { mode: 'enforce' } } as ReturnType<
            typeof getConfig
        >)
        expect(enforcesStorageQuota()).toBe(true)
        jest.mocked(getConfig).mockReturnValue({ storageQuotaOptions: { mode: 'observe' } } as ReturnType<
            typeof getConfig
        >)
        expect(enforcesStorageQuota()).toBe(false)
    })
})

import { RolesEnum } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import i18next from 'i18next'
import { publicFileParseStatus } from './file-asset-public'
import { embeddingProviderMessage } from './embedding-provider-error'

describe('application file parse diagnostics', () => {
    beforeAll(async () => {
        await i18next.init({
            lng: 'en',
            resources: {
                en: {
                    'server-ai': {
                        Error: {
                            application_storage_limit: 'Storage limit reached',
                            ApplicationRuntimeFailed: 'Task could not be completed',
                            file_embedding_provider_credentials: 'Check model access',
                            file_embedding_provider_rate_limit: 'Model request limit reached'
                        }
                    }
                }
            }
        })
    })
    beforeEach(() => jest.spyOn(RequestContext, 'currentUser').mockReturnValue({ role: { name: RolesEnum.APP_USER } }))
    afterEach(() => jest.restoreAllMocks())
    it('retains the known storage recovery reason', () => {
        expect(publicFileParseStatus({ error: 'APP_PLATFORM_FAILURE:application_storage_limit' }).error).toBe(
            'Storage limit reached'
        )
    })
    it('does not expose arbitrary database or provider errors', () => {
        expect(publicFileParseStatus({ error: 'SELECT private_content FROM private_table' }).error).toBe(
            'Task could not be completed'
        )
        expect(publicFileParseStatus({ error: '401 permission denied secret' }).error).toBe(
            'Task could not be completed'
        )
    })
    it('publishes only the controlled provider failure discriminator', () => {
        expect(publicFileParseStatus({ error: embeddingProviderMessage('credentials') }).error).toBe(
            'Check model access'
        )
        expect(publicFileParseStatus({ error: embeddingProviderMessage('rate_limit') }).error).toBe(
            'Model request limit reached'
        )
    })
})

import { BadRequestException } from '@nestjs/common'
import { environment } from '@xpert-ai/server-config'
import { encryptSecret } from '@xpert-ai/server-core'
import type { ConnectorCredential } from '@xpert-ai/plugin-sdk'
import { init } from 'i18next'
import {
    createHarness,
    createMailStrategy,
    projectBinding,
    read,
    send,
    useInvocationHarness
} from './connector-invocation.test-fixture'

describe('Connector invocation recovery', () => {
    useInvocationHarness()
    beforeAll(async () => {
        await init({ lng: 'en', resources: {} })
    })

    const privateDetails = 'smtp.internal:587 10.0.0.8 password=secret'
    const privateCode = 'API_KEY_PRIVATE_VALUE'

    it.each([
        [
            { code: 'MAIL_QUERY_INVALID' },
            'MAIL_QUERY_INVALID',
            'invalid_input',
            'not_applied',
            false,
            /correct the input/i
        ],
        [{ reason: 'invalid_input' }, 'operation_failed', 'invalid_input', 'not_applied', false, /correct the input/i],
        [
            { response: { code: 'MAIL_CREDENTIAL_INVALID' } },
            'MAIL_CREDENTIAL_INVALID',
            'configuration',
            'not_applied',
            false,
            /configuration/i
        ],
        [{ code: 'MAIL_AUTH_FAILED' }, 'MAIL_AUTH_FAILED', 'authentication', 'not_applied', false, /authorization/i],
        [
            { code: 'MAIL_CONNECTION_TIMEOUT', retryable: true },
            'MAIL_CONNECTION_TIMEOUT',
            'timeout',
            'unknown',
            false,
            /verify the external result/i
        ],
        [
            { code: 'MAIL_DELIVERY_UNKNOWN', retryable: true, outcomeCertainty: 'not_applied' },
            'MAIL_DELIVERY_UNKNOWN',
            'operation_failed',
            'unknown',
            false,
            /verify the external result/i
        ],
        [
            { code: 'ETIMEDOUT', retryable: true, outcomeCertainty: 'not_applied' },
            'ETIMEDOUT',
            'timeout',
            'not_applied',
            true,
            /availability/i
        ],
        [
            { code: privateCode, reason: privateDetails, outcomeCertainty: privateDetails },
            'operation_failed',
            'operation_failed',
            'unknown',
            false,
            /verify the external result/i
        ],
        [
            { outcomeCertainty: 'applied', retryable: true },
            'operation_failed',
            'operation_failed',
            'applied',
            false,
            /do not repeat/i
        ]
    ] as const)(
        'sanitizes a dispatched failure with %j',
        async (details, code, reason, outcomeCertainty, retryable, hint) => {
            const f = await createHarness({ bindings: [projectBinding()] })
            const original = Object.assign(new Error(privateDetails), details, {
                cause: new Error(privateDetails),
                recovery: privateDetails
            })
            jest.mocked(f.mail.operations.invoke).mockRejectedValueOnce(original)
            const error = await f
                .scoped()
                .invoke(send)
                .catch((failure: unknown) => failure)
            expect(error).toMatchObject({
                code,
                reason,
                outcomeCertainty,
                retryable,
                message: expect.stringMatching(hint)
            })
            expect(error).not.toHaveProperty('cause')
            expect(error).not.toHaveProperty('recovery')
            expect(error).toBeInstanceOf(Error)
            if (error instanceof Error) expect(error.stack).not.toContain(privateDetails)
            expect(JSON.stringify([error, f.audits])).not.toMatch(
                /smtp\.internal|10\.0\.0\.8|password|API_KEY_PRIVATE_VALUE/
            )
            expect(f.audits.at(-1)).toMatchObject({ errorCode: code })
            expect(f.mail.operations.invoke).toHaveBeenCalledTimes(1)
        }
    )

    it('marks credential and descriptor failures as not applied without leaking provider diagnostics', async () => {
        const f = await createHarness({ bindings: [projectBinding()] })
        const timeout = Object.assign(new Error(privateDetails), { code: 'ETIMEDOUT', retryable: true })
        f.connectors.resolveSharedConnectorCredential.mockRejectedValueOnce(timeout)
        const api = f.scoped()
        await expect(api.invoke(send)).rejects.toMatchObject({
            code: 'ETIMEDOUT',
            reason: 'timeout',
            outcomeCertainty: 'not_applied',
            retryable: true
        })
        f.connectors.resolveSharedConnectorCredential.mockRejectedValueOnce(new BadRequestException(privateDetails))
        await expect(api.invoke(send)).rejects.toMatchObject({
            code: 'binding_unhealthy',
            reason: 'configuration',
            outcomeCertainty: 'not_applied',
            retryable: false
        })
        jest.spyOn(f.mail.operations, 'list').mockImplementation(() => {
            throw timeout
        })
        await expect(api.listOperations(read)).rejects.toMatchObject({
            code: 'ETIMEDOUT',
            outcomeCertainty: 'not_applied',
            message: expect.not.stringContaining(privateDetails)
        })
        await expect(api.invoke(send)).rejects.toMatchObject({ code: 'ETIMEDOUT', outcomeCertainty: 'not_applied' })
        expect(f.mail.operations.invoke).not.toHaveBeenCalled()
    })
})

const account = { userId: 'account-a', email: 'first@example.test' }
const data = {
    accessToken: 'old-access',
    refreshToken: 'old-refresh',
    app: { clientSecret: 'static-key' },
    region: 'east'
}
function ciphertext(credential: ConnectorCredential) {
    return encryptSecret(
        JSON.stringify({ version: 1, authMethodId: 'account', credential }),
        environment.secretsEncryptionKey
    )
}

async function expiredConnector(initial: ConnectorCredential = { data, profile: account }) {
    const binding = projectBinding()
    binding.authMethodId = 'account'
    binding.connectionAttemptId = 'attempt-1'
    binding.profile = account
    binding.credentialCiphertext = ciphertext(initial)
    binding.expiresAt = new Date(0)
    const bindings = [binding]
    const { strategy, operations, receivedContexts } = createMailStrategy()
    strategy.definition = {
        provider: 'mail',
        label: 'Mail',
        authMethods: [{ type: 'oauth2', id: 'account', label: 'Account' }]
    }
    const renewed = {
        data: { ...data, accessToken: 'new-access', refreshToken: 'new-refresh' },
        expiresAt: new Date(Date.now() + 3600000).toISOString()
    }
    const refresh = jest.fn(async (): Promise<ConnectorCredential> => renewed)
    strategy.refreshConnectionCredential = refresh
    const f = await createHarness({ bindings, strategy })
    jest.mocked(f.legacyFactory.resolveSharedConnectorCredential).mockRestore()
    const api = f.scoped()
    const { connectorId, connectorVersion } = await api.listOperations(read)
    const expected = { expectedConnectorId: connectorId, expectedConnectorVersion: connectorVersion }
    return {
        binding,
        bindings,
        api,
        expected,
        operations,
        receivedContexts,
        strategy,
        refresh,
        renewed
    }
}

describe('Expected connector version across credential refresh', () => {
    useInvocationHarness()
    const conflict = { status: 409, code: 'connector_binding_changed' }

    it('preserves the listed version across repeated OAuth rotations and fresh reads of the persisted record', async () => {
        const { binding, bindings, api, expected, operations, receivedContexts, refresh } = await expiredConnector()
        const previous = binding.credentialCiphertext
        await expect(api.invoke({ ...send, ...expected })).resolves.toMatchObject({
            connectorVersion: expected.expectedConnectorVersion
        })
        expect(binding.credentialCiphertext).not.toBe(previous)
        expect(receivedContexts[0].credentials).toMatchObject({ accessToken: 'new-access' })
        bindings[0] = Object.assign(projectBinding(), binding, { expiresAt: new Date(0) })
        await expect(api.listOperations({ ...read, ...expected })).resolves.toMatchObject({
            connectorVersion: expected.expectedConnectorVersion
        })
        await expect(api.invoke({ ...read, ...expected })).resolves.toMatchObject({
            connectorVersion: expected.expectedConnectorVersion
        })
        expect(refresh).toHaveBeenCalledTimes(2)
        expect(operations.invoke).toHaveBeenCalledTimes(2)
    })

    it('keeps a legacy OAuth version when the optional app configuration remains absent', async () => {
        const { api, strategy, expected, receivedContexts } = await expiredConnector({
            data: { appId: 'app', accessToken: 'expired', refreshToken: 'refresh' }
        })
        delete strategy.refreshConnectionCredential
        strategy.refreshCredential = async () => ({ appId: 'app', accessToken: 'renewed', refreshToken: 'rotated' })
        await expect(api.invoke({ ...read, ...expected })).resolves.toMatchObject({
            connectorVersion: expected.expectedConnectorVersion
        })
        expect(receivedContexts[0].credentials).toMatchObject({ accessToken: 'renewed' })
    })

    it('detects provider mutation of the original credential while refreshing', async () => {
        const { api, strategy, expected, operations } = await expiredConnector()
        strategy.refreshConnectionCredential = async ({ credential }) => {
            credential.data.region = 'west'
            credential.data.accessToken = 'renewed'
            return credential
        }
        await expect(api.invoke({ ...send, ...expected })).rejects.toMatchObject(conflict)
        expect(operations.invoke).not.toHaveBeenCalled()
    })

    it.each([
        { data: { ...data, region: 'west' } },
        { data: { ...data, app: { clientSecret: 'different-key' } } },
        { data, profile: { ...account, userId: 'account-b' } },
        { data, scopes: ['additional-scope'] }
    ])('rejects a refresh that changes configuration, permissions or account %#', async (credential) => {
        const { api, expected, operations, refresh } = await expiredConnector()
        refresh.mockResolvedValueOnce(credential)
        await expect(api.invoke({ ...send, ...expected })).rejects.toMatchObject(conflict)
        expect(operations.invoke).not.toHaveBeenCalled()
    })

    it('does not classify static credential rotation as OAuth based on token-shaped fields', async () => {
        const { api, expected, operations, strategy } = await expiredConnector()
        strategy.definition = {
            provider: 'mail',
            label: 'Mail',
            authMethods: [{ type: 'api_key', id: 'account', label: 'Key', credentials: { fields: [] } }]
        }
        await expect(api.invoke({ ...send, ...expected })).rejects.toMatchObject(conflict)
        expect(operations.invoke).not.toHaveBeenCalled()
    })

    it('maps a failed refresh compare-and-set after concurrent reconnection to a conflict', async () => {
        const { api, binding, bindings, expected, operations, refresh, renewed } = await expiredConnector()
        const replacement = ciphertext({ data: { ...data, region: 'west' } })
        refresh.mockImplementationOnce(async () => {
            bindings[0] = Object.assign(projectBinding(), binding, {
                connectionAttemptId: 'attempt-2',
                credentialCiphertext: replacement
            })
            return renewed
        })
        await expect(api.invoke({ ...send, ...expected })).rejects.toMatchObject(conflict)
        expect(bindings[0].credentialCiphertext).toBe(replacement)
        expect(operations.invoke).not.toHaveBeenCalled()
    })

    it.each([
        { connectionAttemptId: 'attempt-2' },
        { appIntegrationId: 'another-app' },
        { profile: { userId: 'account-b' } },
        { credentialCiphertext: ciphertext({ data: { ...data, app: { clientSecret: 'new-key' } } }) }
    ])('checks the authoritative binding again after a successful refresh %#', async (change) => {
        const { api, binding, bindings, expected, operations, strategy } = await expiredConnector()
        strategy.resolveRuntimeCredential = ({ credential }) => {
            bindings[0] = Object.assign(projectBinding(), binding, change)
            return { accessToken: credential.data.accessToken }
        }
        await expect(api.invoke({ ...send, ...expected })).rejects.toMatchObject(conflict)
        expect(operations.invoke).not.toHaveBeenCalled()
    })
})

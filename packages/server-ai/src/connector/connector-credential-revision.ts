import { environment } from '@xpert-ai/server-config'
import { decryptSecret } from '@xpert-ai/server-core'
import {
    getConnectorAuthMethods,
    type ConnectorCredential,
    type ConnectorStrategyDefinition
} from '@xpert-ai/plugin-sdk'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { Connector } from './connector.entity'

/** Only the host writes this field, outside the provider's credential, inside the authenticated envelope. */
export function credentialRevision(ciphertext: string) {
    try {
        const stored: unknown = JSON.parse(decryptSecret(ciphertext, environment.secretsEncryptionKey))
        if (
            stored &&
            typeof stored === 'object' &&
            'version' in stored &&
            stored.version === 1 &&
            'bindingRevision' in stored &&
            typeof stored.bindingRevision === 'string' &&
            /^[a-f0-9]{64}$/.test(stored.bindingRevision)
        ) {
            return stored.bindingRevision
        }
    } catch {
        // Unreadable material must never match a previous revision. Projection still enforces decryption.
    }
    return createHash('sha256').update(ciphertext).digest('hex')
}

function stableConfiguration(binding: Connector, credential: ConnectorCredential) {
    // Legacy adapters may include optional fields set to undefined, which JSON storage omits.
    const data = Object.fromEntries(
        Object.entries(credential.data).filter(
            ([key, value]) => key !== 'accessToken' && key !== 'refreshToken' && value !== undefined
        )
    )
    return structuredClone({
        data,
        profile: credential.profile ?? binding.profile ?? null,
        scopes: credential.scopes ?? binding.scopes ?? null
    })
}

/** Snapshot before calling the provider, which may mutate its argument while rotating tokens. */
export function snapshotOAuthConfiguration(
    definition: ConnectorStrategyDefinition,
    binding: Connector,
    authMethodId: string,
    credential: ConnectorCredential
) {
    const method = getConnectorAuthMethods(definition).find((item) => item.id === authMethodId)
    if (method?.type !== 'oauth2' || typeof credential.data.accessToken !== 'string') return undefined
    const before = stableConfiguration(binding, credential)
    return (next: ConnectorCredential) =>
        typeof next.data.accessToken === 'string' && isDeepStrictEqual(before, stableConfiguration(binding, next))
}

import { BadRequestException } from '@nestjs/common'
import type { ConnectorAuthMethodDefinition } from '@xpert-ai/plugin-sdk'
import { resolveConnectorValues } from './connector-secret-values'

const method = {
    type: 'api_key',
    id: 'mail',
    label: 'Mail',
    credentials: {
        fields: [
            { name: 'host', label: 'Host', type: 'text' },
            { name: 'imapPassword', label: 'IMAP', type: 'password' },
            { name: 'smtpPassword', label: 'SMTP', secret: true }
        ],
        defaultValues: { host: 'default.example', imapPassword: '', smtpPassword: '' }
    }
} satisfies ConnectorAuthMethodDefinition
const stored = { host: 'one.example', imapPassword: 'stored-imap', smtpPassword: 'stored-smtp' }

describe('connector secret updates', () => {
    it.each([undefined, {}, { imapPassword: ' ', smtpPassword: null }, { host: stored.host }])(
        'preserves both credentials when the target is unchanged (%j)',
        (raw) => expect(resolveConnectorValues(method, { values: raw }, stored)).toEqual(stored)
    )

    it.each([
        { host: 'other.example' },
        { host: 'other.example', imapPassword: 'new' },
        { account: 'other' },
        { imapPassword: ' **** ' },
        { smtpPassword: '*' }
    ])('rejects unsafe updates %j', (raw) => {
        expect(() => resolveConnectorValues(method, { values: raw }, stored)).toThrow(BadRequestException)
    })

    it('restores exact typed values on unchanged Cloud text-field resubmission', () => {
        const form = {
            ...method,
            credentials: {
                fields: [
                    ...method.credentials.fields,
                    { name: 'port', type: 'text', label: 'Port' },
                    { name: 'tls', type: 'text', label: 'TLS' }
                ]
            }
        } satisfies ConnectorAuthMethodDefinition
        const previous = { ...stored, port: 993, tls: false, undeclared: 1 }
        const values = { host: stored.host, port: '993', tls: 'false', imapPassword: '' }
        expect(resolveConnectorValues(form, { values }, previous)).toEqual({ ...stored, port: 993, tls: false })
        for (const change of [{ port: '0993' }, { port: '994' }, { tls: '0' }, { tls: 'true' }, { undeclared: '1' }]) {
            expect(() => resolveConnectorValues(form, { values: { ...values, ...change } }, previous)).toThrow(
                BadRequestException
            )
        }
    })

    it('allows changing the target with both fresh credentials', () => {
        const updated = { host: 'other.example', imapPassword: 'new-imap', smtpPassword: 'new-smtp' }
        expect(resolveConnectorValues(method, { values: updated }, stored)).toEqual(updated)
        expect(resolveConnectorValues(method, { values: { smtpPassword: 'new' } }, stored)).toEqual({
            ...stored,
            smtpPassword: 'new'
        })
    })
})

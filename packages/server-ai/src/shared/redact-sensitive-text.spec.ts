import { redactCredentials } from './redact-credentials'
import { redactSensitiveText } from './redact-sensitive-text'

it.each([
    'api_key=private',
    'password: private',
    'client_secret: private',
    'Authorization: Bearer private',
    'https://host/file?signature=private',
    'https://user:private@example.test/a',
    'private@example.test',
    'cs-x-private',
    'ghp_private',
    'github_pat_private',
    'xoxb-private',
    'eyJprivate.payload.signature',
    '密钥：private',
    '-----BEGIN PRIVATE KEY-----\nprivate\n-----END PRIVATE KEY-----'
])('redacts common credentials in otherwise visible display text (%#)', (value) => {
    const result = redactSensitiveText('Review ' + value)
    expect(result).not.toContain('private')
    expect(result).toContain('Review ')
    expect(result).toContain('[REDACTED]')
})

it('combines credential and email redaction without changing credential-only callers', () => {
    const text = 'Bearer example\nContact reviewer@example.test for PR #42'
    expect(redactCredentials(text)).toBe('Bearer [REDACTED]\nContact reviewer@example.test for PR #42')
    expect(redactSensitiveText(text)).toBe('Bearer [REDACTED]\nContact [REDACTED] for PR #42')
})

it('redacts an incomplete private key through the end of the text', () => {
    expect(redactSensitiveText('Note\n-----BEGIN RSA PRIVATE KEY-----\nsecret material')).toBe('Note\n[REDACTED]')
})

it('preserves ordinary text and normalizes absent display values', () => {
    const text = '请审阅 PR #42。\nSee https://example.test/review/42'
    expect(redactSensitiveText(text)).toBe(text)
    expect(redactSensitiveText(null)).toBe('')
    expect(redactSensitiveText()).toBe('')
})

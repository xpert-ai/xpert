import { redactCredentials } from './redact-credentials'

/** Redact common secrets and email addresses in display text after selecting the allowed fields. */
export function redactSensitiveText(text?: string | null) {
    return redactCredentials(text ?? '')
        .replace(/-----BEGIN [\w ]*PRIVATE KEY-----[\s\S]*?(?:-----END [\w ]*PRIVATE KEY-----|$)/g, '[REDACTED]')
        .replace(/\b(?:cs-x-|gh[pousr]_|github_pat_|xox[baprs]-)[\w-]+|\beyJ[\w-]+\.[\w-]+\.[\w-]+/gi, '[REDACTED]')
        .replace(/\b[\w+-]+:\/\/[^/\s]+@/gi, '[REDACTED]@')
        .replace(/\b[\w.+-]{1,128}@[\w.-]{1,255}\.[a-z]{2,}\b/gi, '[REDACTED]')
        .replace(/((?:secret|token|signature|password|api[_-]?key|密码|密钥)["'\s:=：]+)[^"'\s,&}]+/gi, '$1[REDACTED]')
}

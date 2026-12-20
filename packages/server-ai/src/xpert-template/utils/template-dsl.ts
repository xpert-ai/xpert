import { parse } from 'yaml'

/** Plugin templates often embed large images in JSON.stringify output. */
export function parseTemplateDsl(content: string): unknown {
    if (content.startsWith('{"')) {
        try {
            const value: unknown = JSON.parse(content)
            // Round-trip before accepting JSON so duplicate keys still reach YAML's validation.
            if (JSON.stringify(value) === content) return value
        } catch {
            // Flow-style YAML may also start with a quoted key.
        }
    }
    return parse(content)
}

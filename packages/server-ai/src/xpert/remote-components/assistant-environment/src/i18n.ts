import en from './locales/en.json'
import zh from './locales/zh-Hans.json'

export type EnvironmentTextKey = keyof typeof en
export type EnvironmentText = (key: EnvironmentTextKey, params?: Record<string, string>) => string

export function useText(locale: string): EnvironmentText {
    const messages: typeof en = locale.toLowerCase().startsWith('zh') ? zh : en
    return (key, params) => {
        let value = messages[key]
        for (const [name, replacement] of Object.entries(params ?? {})) {
            value = value.replaceAll(`{${name}}`, replacement)
        }
        return value
    }
}

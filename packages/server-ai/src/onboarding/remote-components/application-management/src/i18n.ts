import en from './locales/en.json'
import simplified from './locales/zh-Hans.json'
import traditional from './locales/zh-Hant.json'
import ja from './locales/ja.json'
export type Message = keyof typeof en
export function labels(locale: string) {
    const zh = /^zh/i.test(locale)
    const tw = zh && /tw|hant|hk/i.test(locale)
    const jp = /^ja/i.test(locale)
    const dict: typeof en = tw ? traditional : zh ? simplified : jp ? ja : en
    return {
        locale,
        t: (key: Message, n?: number) => (n === undefined ? dict[key] : dict[key].replace('{n}', String(n))),
        text: (value?: string | object | null) => {
            if (!value || typeof value === 'string') return value || ''
            for (const key of [
                locale,
                locale.replace('-', '_'),
                tw ? 'zh_Hant' : jp ? 'ja_JP' : zh ? 'zh_Hans' : 'en_US',
                'en_US',
                'zh_Hans'
            ]) {
                const label: unknown = Reflect.get(value, key)
                if (typeof label === 'string' && label.trim()) return label
            }
            return ''
        }
    }
}
export type Labels = ReturnType<typeof labels>

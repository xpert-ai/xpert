import { resolveI18nText, type I18nText } from '@xpert-ai/contracts'

/** Project only localized text from plugin metadata into the authoring API. */
export function middlewareToolTitle(name: string, value: unknown): I18nText {
    const en_US = resolveI18nText(value, 'en-US')
    if (!en_US) return name
    if (typeof value === 'string') return en_US
    return {
        en_US,
        zh_Hans: resolveI18nText(value, 'zh-Hans') ?? en_US,
        zh_Hant: resolveI18nText(value, 'zh-Hant') ?? en_US
    }
}

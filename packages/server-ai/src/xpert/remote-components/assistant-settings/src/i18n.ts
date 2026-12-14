import { createContext, useContext } from 'react'
import type { z } from 'zod'
import type { label, Section } from './model'
import en from './locales/en.json'
import zh from './locales/zh-Hans.json'

export const Locale = createContext('en-US')

export function matchesSection(section: Section, query: string) {
    const key = `section.${section}` as const
    return [en[key], zh[key], section].some((name) => name.toLowerCase().includes(query.trim().toLowerCase()))
}

export function useText() {
    const chinese = useContext(Locale).toLowerCase().startsWith('zh')
    const messages: typeof en = chinese ? zh : en
    function t(key: keyof typeof en, number?: number) {
        return number === undefined ? messages[key] : messages[key].replace('{number}', String(number))
    }
    function local(value: z.output<typeof label>, fallback = '') {
        if (typeof value === 'string') return value
        return (chinese ? value?.zh_Hans : value?.en_US) || value?.en_US || value?.zh_Hans || fallback
    }
    return { t, local }
}

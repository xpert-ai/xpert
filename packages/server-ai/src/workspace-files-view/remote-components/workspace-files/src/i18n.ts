import { createContext, useContext, useMemo } from 'react'
import en from './messages-en.json'
import zh from './messages-zh.json'

export const FilesLocale = createContext('en-US')
export type FilesMessage = keyof typeof en
export function useFilesTranslation() {
    const locale = useContext(FilesLocale)
    return useMemo(
        () => ({
            t: (key: FilesMessage, parameters?: { [name: string]: string | number }) => {
                const messages: typeof en = locale.startsWith('zh') ? zh : en
                return messages[key].replace(/\{\{(\w+)\}\}/g, (_match, name: string) =>
                    String(parameters?.[name] ?? '')
                )
            }
        }),
        [locale]
    )
}

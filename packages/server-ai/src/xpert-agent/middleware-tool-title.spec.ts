import { resolveI18nText } from '@xpert-ai/contracts'
import { middlewareToolTitle } from './middleware-tool-title'

describe('middleware authoring titles', () => {
    it('preserves language switching without exposing unrelated metadata', () => {
        const title = middlewareToolTitle('skill_engineering_get', {
            en_US: 'Inspect skill',
            zh_Hans: '查看技能材料',
            zh_Hant: '檢視技能資料',
            internal: { secret: 'not public' }
        })
        expect(resolveI18nText(title, 'zh-Hans')).toBe('查看技能材料')
        expect(resolveI18nText(title, 'en-US')).toBe('Inspect skill')
        expect(resolveI18nText(title, 'zh-Hant')).toBe('檢視技能資料')
        expect(title).not.toHaveProperty('internal')
    })

    it.each([undefined, null, {}, { en_US: ' ' }, { en_US: 42 }, ' '])(
        'falls back to the callable name for missing or invalid titles: %p',
        (value) => expect(middlewareToolTitle('stable_name', value)).toBe('stable_name')
    )

    it('supports plain titles, locale aliases and partial catalogs', () => {
        expect(middlewareToolTitle('stable_name', ' Plain title ')).toBe('Plain title')
        expect(middlewareToolTitle('stable_name', { en_US: 'English only' })).toMatchObject({
            en_US: 'English only',
            zh_Hans: 'English only'
        })
        expect(
            middlewareToolTitle('stable_name', { 'en-US': 'Inspect skill', 'zh-Hans': '查看技能材料' })
        ).toMatchObject({ en_US: 'Inspect skill', zh_Hans: '查看技能材料' })
    })
})

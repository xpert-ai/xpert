import en from '../i18n/en.json'
import enUS from '../i18n/en-US.json'
import zhHans from '../i18n/zh-Hans.json'

describe('group user-facing messages', () => {
    it('keeps event, card and neutral resource labels in every supported server locale', () => {
        for (const locale of [en, enUS, zhHans]) {
            expect(locale.GroupEvent.AutoFollowUp).toContain('{{title}}')
            expect(locale.GroupEvent.AutoFollowUp).toContain('{{question}}')
            expect(locale.GroupCard.ReviewRequest).toContain('{{sequence}}')
            expect(locale.GroupCard.ReviewRequest).toContain('{{quote}}')
            expect(locale.ResourceCard.Record).toBeTruthy()
        }
    })
})

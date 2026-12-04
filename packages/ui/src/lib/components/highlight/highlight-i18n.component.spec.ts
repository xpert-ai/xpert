import { signal } from '@angular/core'
import { ComponentFixture, TestBed } from '@angular/core/testing'
import { createInstance } from 'i18next'

import en from '../../../i18n/en.json'
import zhHans from '../../../i18n/zh-Hans.json'
import zhHant from '../../../i18n/zh-Hant.json'
import { provideUiI18nAdapter } from '../../core/i18n/ui-i18n.service'
import { ZardHighlightComponent } from './highlight.component'

describe('ZardHighlightComponent i18n', () => {
  async function createHighlight(initialLanguage = 'en') {
    const language = signal(initialLanguage)
    const translator = createInstance()
    await translator.init({
      lng: initialLanguage,
      fallbackLng: 'en',
      defaultNS: 'xp-ui',
      resources: {
        en: { 'xp-ui': en },
        'zh-Hans': { 'xp-ui': zhHans },
        'zh-Hant': { 'xp-ui': zhHant }
      }
    })
    TestBed.configureTestingModule({
      imports: [ZardHighlightComponent],
      providers: [
        provideUiI18nAdapter({
          language,
          translate: (key, options) => translator.t(key, options)
        })
      ]
    })
    return { fixture: renderHighlight(), language }
  }

  function renderHighlight() {
    const fixture = TestBed.createComponent(ZardHighlightComponent)
    fixture.componentRef.setInput('zOpen', true)
    fixture.componentRef.setInput('zSteps', [{ title: 'First' }, { title: 'Second' }, { title: 'Third' }])
    fixture.componentRef.setInput('zCurrent', 1)
    fixture.detectChanges()
    return fixture
  }

  function expectLabels(fixture: ComponentFixture<ZardHighlightComponent>, labels: typeof en.highlight) {
    const element: HTMLElement = fixture.nativeElement
    fixture.componentRef.setInput('zCurrent', 1)
    fixture.detectChanges()
    expect(element.querySelector('[data-slot="highlight-prev"]')?.textContent?.trim()).toBe(labels.previous)
    expect(element.querySelector('[data-slot="highlight-next"]')?.textContent?.trim()).toBe(labels.next)
    expect(element.querySelector('[data-slot="highlight-close"]')?.getAttribute('aria-label')).toBe(labels.close)
    fixture.componentRef.setInput('zCurrent', 2)
    fixture.detectChanges()
    expect(element.querySelector('[data-slot="highlight-finish"]')?.textContent?.trim()).toBe(labels.finish)
  }

  it.each([
    ['en', { previous: 'Previous', next: 'Next', finish: 'Finish', close: 'Close' }],
    ['zh-Hans', { previous: '上一步', next: '下一步', finish: '完成', close: '关闭' }],
    ['zh-Hant', { previous: '上一步', next: '下一步', finish: '完成', close: '關閉' }]
  ] as const)('renders default actions and the close label in %s', async (locale, labels) => {
    const { fixture } = await createHighlight(locale)
    expectLabels(fixture, labels)
  })

  it('updates open-guide labels when the adapter language changes', async () => {
    const { fixture, language } = await createHighlight()
    const element: HTMLElement = fixture.nativeElement
    for (const [locale, labels] of [
      ['zh-Hans', zhHans.highlight],
      ['zh-Hant', zhHant.highlight],
      ['en', en.highlight]
    ] as const) {
      language.set(locale)
      fixture.detectChanges()
      expect(element.querySelector('[data-slot="highlight-close"]')?.getAttribute('aria-label')).toBe(labels.close)
      expectLabels(fixture, labels)
    }
  })

  it('keeps explicit action and close labels when the language changes', async () => {
    const { fixture, language } = await createHighlight('zh-Hans')
    fixture.componentRef.setInput('zPrevText', 'Go back')
    fixture.componentRef.setInput('zNextText', 'Continue')
    fixture.componentRef.setInput('zFinishText', 'Start setup')
    fixture.componentRef.setInput('zCloseText', 'Dismiss guide')
    const labels = { previous: 'Go back', next: 'Continue', finish: 'Start setup', close: 'Dismiss guide' }
    expectLabels(fixture, labels)
    language.set('zh-Hant')
    expectLabels(fixture, labels)
  })

  it('preserves an explicit empty label and restores translation when the override is removed', async () => {
    const { fixture } = await createHighlight('zh-Hans')
    const element: HTMLElement = fixture.nativeElement
    fixture.componentRef.setInput('zNextText', '')
    fixture.detectChanges()
    expect(element.querySelector('[data-slot="highlight-next"]')?.textContent?.trim()).toBe('')
    fixture.componentRef.setInput('zNextText', undefined)
    fixture.detectChanges()
    expect(element.querySelector('[data-slot="highlight-next"]')?.textContent?.trim()).toBe('下一步')
  })

  it('uses English defaults without a host translation adapter', () => {
    TestBed.configureTestingModule({ imports: [ZardHighlightComponent] })
    expectLabels(renderHighlight(), { previous: 'Previous', next: 'Next', finish: 'Finish', close: 'Close' })
  })
})

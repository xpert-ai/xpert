import { provideHttpClient } from '@angular/common/http'
import { TestBed } from '@angular/core/testing'
import { TranslateModule } from '@ngx-translate/core'
import type { TemplateRow } from '../directory/resources'
import { TemplateDirectoryComponent } from './template-directory.component'

jest.mock('@cloud/app/@shared/avatar', () =>
  jest.requireActual('@cloud/app/@shared/avatar/emoji-avatar/avatar.component')
)
jest.mock('@cloud/app/@shared/avatar/emoji-avatar-editor/avatar-editor.component', () => ({
  EmojiAvatarEditorComponent: class {}
}))

describe('TemplateDirectoryComponent', () => {
  function render() {
    const row: TemplateRow = {
      key: 'sales',
      kind: 'templates',
      title: 'Sales advisor',
      subtitle: 'Sales advisor',
      category: 'sales',
      avatar: { url: 'data:image/png;base64,AAAA' },
      description: 'Prepare a meeting brief.',
      action: 'Create',
      details: jest.fn(),
      run: jest.fn()
    }
    TestBed.configureTestingModule({
      imports: [TemplateDirectoryComponent, TranslateModule.forRoot()],
      providers: [provideHttpClient()]
    })
    const fixture = TestBed.createComponent(TemplateDirectoryComponent)
    fixture.componentRef.setInput('rows', [
      row,
      { ...row, key: 'helper', title: 'Helper', subtitle: 'Tools', avatar: {} }
    ])
    fixture.detectChanges()
    const cards = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('z-card')
    return { row, cards }
  }

  it('shows the portrait and category, omits duplicate provider names and falls back to initials', () => {
    const { row, cards } = render()
    expect(cards[0].querySelector('img')?.getAttribute('src')).toBe(row.avatar.url)
    expect(cards[0].textContent.match(/Sales advisor/g)).toHaveLength(1)
    expect(cards[0].textContent).toContain('XP.Xpert.Categories.sales')
    expect(cards[1].textContent).toContain('Tools')
    expect(cards[1].querySelector('emoji-avatar')?.textContent.trim()).toBe('H')
  })

  it('exposes separate, named buttons for details and creation', () => {
    const { row, cards } = render()
    const [details, create] = Array.from(cards[0].querySelectorAll('button'))
    expect(details.getAttribute('aria-label')).toContain(row.title)
    expect(create.getAttribute('aria-label')).toContain(row.title)
    details.click()
    expect(row.details).toHaveBeenCalledTimes(1)
    expect(row.run).not.toHaveBeenCalled()
    create.click()
    expect(row.run).toHaveBeenCalledTimes(1)
    expect(row.details).toHaveBeenCalledTimes(1)
  })
})

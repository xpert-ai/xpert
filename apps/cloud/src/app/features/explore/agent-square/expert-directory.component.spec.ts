import { TestBed } from '@angular/core/testing'
import { TranslateModule } from '@ngx-translate/core'
import type { ExpertRow } from '../directory/resources'
import { ExpertDirectoryComponent } from './expert-directory.component'

jest.mock('@cloud/app/@shared/avatar', () => {
  const { Component } = jest.requireActual('@angular/core')
  return { EmojiAvatarComponent: Component({ selector: 'emoji-avatar', standalone: true, template: '' })(class {}) }
})

function expert(key: string, overrides: Partial<ExpertRow> = {}): ExpertRow {
  return {
    kind: 'experts',
    key,
    title: key,
    tags: ['Workflow'],
    description: 'Assistant ' + key,
    action: 'Start',
    run: jest.fn(),
    ...overrides
  }
}

describe('ExpertDirectoryComponent', () => {
  function render(rows: ExpertRow[], total = rows.length) {
    TestBed.configureTestingModule({ imports: [ExpertDirectoryComponent, TranslateModule.forRoot()] })
    const fixture = TestBed.createComponent(ExpertDirectoryComponent)
    fixture.componentRef.setInput('rows', rows)
    fixture.componentRef.setInput('total', total)
    fixture.componentRef.setInput('recommend', true)
    fixture.detectChanges()
    return { fixture, view: fixture.componentInstance, element: fixture.nativeElement as HTMLElement }
  }

  it('rotates within the loaded profiles, preserving server rank, unique rows and the total across pages', () => {
    const rows = [
      expert('A', { featured: true, description: '' }),
      expert('B', { description: '' }),
      expert('C'),
      expert('D'),
      expert('E'),
      expert('F')
    ]
    const { view, fixture, element } = render(rows, 75)
    expect(view.picks().map((row) => row.key)).toEqual(['A', 'C', 'D'])
    expect(view.remaining().map((row) => row.key)).toEqual(['B', 'E', 'F'])
    expect(view.count()).toBe(72)
    expect(element.querySelectorAll('z-card')).toHaveLength(3)
    expect(element.querySelectorAll('li')).toHaveLength(3)
    view.next()
    expect(view.picks().map((row) => row.key)).toEqual(['E', 'F', 'A'])
    expect(view.remaining().map((row) => row.key)).toEqual(['B', 'C', 'D'])
    fixture.componentRef.setInput('recommend', false)
    fixture.detectChanges()
    expect(view.remaining()).toEqual(rows)
    expect(view.count()).toBe(75)
    expect(element.querySelectorAll('z-card')).toHaveLength(0)
  })

  it('keeps a short directory together and exposes only valid actions', () => {
    const rows = [
      expert('A'),
      expert('B', { accessLabel: 'Pending', disabled: true, action: 'Pending' }),
      expert('C', { accessLabel: 'Rejected', action: 'Request access' })
    ]
    const { view, element } = render(rows)
    expect(view.picks()).toEqual([])
    expect(element.querySelectorAll('li button')).toHaveLength(2)
    expect(element.textContent).toContain('Pending')
    expect(element.textContent).toContain('Rejected')
    element.querySelector<HTMLButtonElement>('[aria-label="Request access C"]')?.click()
    expect(rows[2].run).toHaveBeenCalledTimes(1)
    expect(rows[1].run).not.toHaveBeenCalled()
  })

  it('leaves pending requests in the list and resets the recommendation group on scope changes', () => {
    const pending = expert('P', { disabled: true, accessLabel: 'Pending' })
    const { view, fixture } = render([pending, expert('A'), expert('B'), expert('C'), expert('D')])
    expect(view.remaining()[0]).toBe(pending)
    view.next()
    expect(view.picks()[0].key).toBe('D')
    fixture.componentRef.setInput('rows', [expert('new'), expert('E'), expert('F'), expert('G')])
    fixture.detectChanges()
    expect(view.picks()[0].key).toBe('new')
    expect(view.remaining().map((row) => row.key)).toEqual(['G'])
  })
})

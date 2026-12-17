import { Component, signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { TranslateModule } from '@ngx-translate/core'
import { ExploreNavigationComponent } from './explore-navigation.component'
import type { ExploreSection } from './explore-navigation'

@Component({
  standalone: true,
  imports: [ExploreNavigationComponent],
  template: `
    <xp-explore-navigation [section]="section()">
      <span exploreTools>Search</span>
      <article>Results</article>
    </xp-explore-navigation>
  `
})
class ExploreHost {
  readonly section = signal<ExploreSection>('all')
}

describe('Explore page header', () => {
  it('reflects the active section and keeps the tools and results without duplicating sidebar navigation', () => {
    TestBed.configureTestingModule({ imports: [TranslateModule.forRoot(), ExploreHost] })
    const fixture = TestBed.createComponent(ExploreHost)
    const el = fixture.nativeElement as HTMLElement
    fixture.detectChanges()
    expect(el.querySelector('h1')?.textContent).toContain('XP.Explore.Directory.Title')
    expect(el.querySelector('[role=tablist], [role=tabpanel], [role=tab]')).toBeNull()
    fixture.componentInstance.section.set('applications')
    fixture.detectChanges()
    expect(el.querySelectorAll('h1')).toHaveLength(1)
    expect(el.querySelector('h1')?.textContent).toContain('XP.Explore.AgentSquare.Catalog.Applications')
    expect(el.querySelector('header [exploreTools]')?.textContent).toBe('Search')
    expect(el.querySelector('main article')?.textContent).toBe('Results')
  })
})

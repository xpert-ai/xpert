import { Component, signal } from '@angular/core'
import { provideRouter } from '@angular/router'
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
  it('renders the active tab directory alongside the tools and results', () => {
    TestBed.configureTestingModule({ imports: [TranslateModule.forRoot(), ExploreHost] })
    const fixture = TestBed.createComponent(ExploreHost)
    const el = fixture.nativeElement as HTMLElement
    fixture.detectChanges()
    expect(el.querySelector('h1')?.textContent).toContain('XP.Explore.Directory.Title')
    expect(el.querySelectorAll('[role=tab]')).toHaveLength(0)
    fixture.componentInstance.section.set('applications')
    fixture.detectChanges()
    expect(el.querySelectorAll('h1')).toHaveLength(1)
    expect(el.querySelector('h1')?.textContent).toContain('XP.Explore.AgentSquare.Catalog.Applications')
    expect(el.querySelector('header [exploreTools]')?.textContent).toBe('Search')
    expect(el.querySelector('main article')?.textContent).toBe('Results')
  })

  it('renders the marketplace tabs in product order and keeps All secondary', () => {
    @Component({
      standalone: true,
      imports: [ExploreNavigationComponent],
      template: `
        <xp-explore-navigation [section]="'experts'" [showTabs]="true" [marketplaceEnabled]="true">
          <article>Results</article>
        </xp-explore-navigation>
      `
    })
    class MarketplaceHost {}

    TestBed.resetTestingModule()
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), MarketplaceHost],
      providers: [provideRouter([])]
    })
    const fixture = TestBed.createComponent(MarketplaceHost)
    fixture.detectChanges()
    const tabs = [...fixture.nativeElement.querySelectorAll('[role=tab]')] as HTMLAnchorElement[]
    expect(tabs.map((tab) => tab.textContent?.trim())).toEqual([
      'XP.Explore.AgentSquare.Catalog.Experts',
      'XP.Explore.AgentSquare.Catalog.Applications',
      'XP.Explore.ConnectorsTab',
      'XP.Explore.SkillsTab',
      'XP.Explore.AgentSquare.Catalog.Templates',
      'XP.Explore.AgentSquare.All'
    ])
    expect(tabs.at(-1)?.getAttribute('href')).toContain('tab=all')
    expect(tabs.at(-1)?.getAttribute('aria-selected')).toBe('false')
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true')
    expect(tabs[0]?.classList.contains('border-primary')).toBe(true)
    expect(tabs[0]?.classList.contains('border-transparent')).toBe(false)
    expect(tabs[1]?.classList.contains('border-transparent')).toBe(true)
  })
})

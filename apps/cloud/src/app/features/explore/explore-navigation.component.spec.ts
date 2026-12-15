import { TestBed } from '@angular/core/testing'
import { provideRouter } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { of } from 'rxjs'
import { Store } from '@cloud/app/@core'
import { ExploreNavigationComponent } from './explore-navigation.component'

jest.mock('@cloud/app/@core', () => ({
  AiFeatureEnum: { FEATURE_XPERT_MARKETPLACE: 'marketplace' },
  Store: class {}
}))

describe('Explore resource navigation', () => {
  async function render(enabled = true, workspaceId: string | null = null) {
    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), ExploreNavigationComponent],
      providers: [
        provideRouter([]),
        {
          provide: Store,
          useValue: {
            featureContextHydrated: true,
            featureContextHydrated$: of(true),
            hasFeatureEnabled: () => enabled
          }
        }
      ]
    }).compileComponents()
    const fixture = TestBed.createComponent(ExploreNavigationComponent)
    fixture.componentRef.setInput('section', enabled ? 'experts' : 'skills')
    fixture.componentRef.setInput('search', 'docs')
    fixture.componentRef.setInput('connectorWorkspaceId', workspaceId)
    fixture.detectChanges()
    return fixture.nativeElement as HTMLElement
  }

  it('exposes one title and six tabs with links that stay in Explore', async () => {
    const el = await render()
    expect(el.querySelectorAll('h1')).toHaveLength(1)
    expect(el.querySelectorAll('[role=tablist]')).toHaveLength(1)
    const tabs = el.querySelectorAll<HTMLAnchorElement>('[role=tab]')
    expect(tabs).toHaveLength(6)
    expect(tabs[1].getAttribute('aria-selected')).toBe('true')
    expect(tabs[1].getAttribute('aria-controls')).toEqual(el.querySelector('[role=tabpanel]')?.id)
    expect(tabs[0].getAttribute('href')).toBe('/explore?search=docs')
    expect(tabs[5].getAttribute('href')).toBe('/explore?tab=connectors&search=docs')
    expect(el.querySelector('header button')?.textContent).toContain('XP.Explore.AgentSquare.Catalog.Experts')
  })

  it('preserves a bookmarked target on the connector link only', async () => {
    const el = await render(true, 'work')
    const tabs = el.querySelectorAll('[role=tab]')
    expect(tabs[5].getAttribute('href')).toBe('/explore?tab=connectors&search=docs&workspaceId=work')
    expect(el.querySelectorAll('[role=tab][href*="workspaceId"]')).toHaveLength(1)
  })

  it('retains the skills and connectors entry points when the marketplace is disabled', async () => {
    const el = await render(false)
    const tabs = el.querySelectorAll('[role=tab]')
    expect(tabs).toHaveLength(2)
    expect(tabs[0].getAttribute('aria-selected')).toBe('true')
    expect(tabs[0].getAttribute('href')).toContain('tab=skills')
    expect(tabs[1].getAttribute('href')).toBe('/explore?tab=connectors&search=docs')
  })
})

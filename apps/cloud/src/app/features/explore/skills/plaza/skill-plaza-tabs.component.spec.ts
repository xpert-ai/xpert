import { OverlayContainer } from '@angular/cdk/overlay'
import { TestBed } from '@angular/core/testing'
import { TranslateModule } from '@ngx-translate/core'
import { SkillPlazaTabsComponent } from './skill-plaza-tabs.component'
import type { SkillPlazaTab } from './skill-plaza.models'

describe('SkillPlazaTabsComponent', () => {
  afterEach(() => {
    TestBed.resetTestingModule()
  })

  it('uses one source menu with counts and emits the selection', async () => {
    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), SkillPlazaTabsComponent]
    }).compileComponents()

    const fixture = TestBed.createComponent(SkillPlazaTabsComponent)
    const selected: SkillPlazaTab[] = []
    fixture.componentRef.setInput('active', 'featured')
    fixture.componentRef.setInput('featuredCount', 6)
    fixture.componentRef.setInput('enterpriseCount', 12)
    fixture.componentRef.setInput('favoritesCount', 2)
    fixture.componentInstance.activeChange.subscribe((tab) => selected.push(tab))
    fixture.detectChanges()

    expect(fixture.nativeElement.querySelector('[role="tablist"]')).toBeNull()
    const trigger = fixture.nativeElement.querySelector('button')
    expect(trigger.textContent).toContain('XP.Explore.OfficialFeatured')
    trigger.click()
    fixture.detectChanges()
    await fixture.whenStable()
    const menu = TestBed.inject(OverlayContainer).getContainerElement()
    expect(menu.textContent).toContain('XP.Explore.EnterpriseArea')
    expect(menu.textContent).toContain('XP.Explore.MyFavorites')
    expect(menu.textContent).toContain('12')
    menu.querySelectorAll<HTMLButtonElement>('button')[1].click()
    fixture.detectChanges()

    expect(selected).toEqual(['enterprise'])
  })
})

import { CommonModule } from '@angular/common'
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import { ZardButtonComponent, ZardIconComponent, ZardMenuImports } from '@xpert-ai/headless-ui'
import { SkillPlazaTab } from './skill-plaza.models'

@Component({
  standalone: true,
  selector: 'xp-skill-plaza-tabs',
  imports: [CommonModule, TranslateModule, ZardButtonComponent, ZardIconComponent, ...ZardMenuImports],
  templateUrl: './skill-plaza-tabs.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class SkillPlazaTabsComponent {
  readonly active = input<SkillPlazaTab>('featured')
  readonly featuredCount = input(0)
  readonly enterpriseCount = input(0)
  readonly favoritesCount = input(0)
  readonly activeChange = output<SkillPlazaTab>()

  readonly options = [
    { id: 'featured', label: 'XP.Explore.OfficialFeatured', count: this.featuredCount },
    { id: 'enterprise', label: 'XP.Explore.EnterpriseArea', count: this.enterpriseCount },
    { id: 'favorites', label: 'XP.Explore.MyFavorites', count: this.favoritesCount }
  ] as const

  setActive(tab: SkillPlazaTab) {
    this.activeChange.emit(tab)
  }
}

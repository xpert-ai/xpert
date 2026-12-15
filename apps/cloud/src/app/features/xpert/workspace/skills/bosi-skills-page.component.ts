import { ZardIconComponent } from '@xpert-ai/headless-ui'
import { ChangeDetectionStrategy, Component } from '@angular/core'
import { RouterLink } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { BosiToolPreferencesComponent } from '../../../chat/bosi/bosi-tool-preferences.component'
import { BosiFacade } from '../../../chat/bosi/bosi.facade'

@Component({
  standalone: true,
  selector: 'xp-bosi-workspace-skills-page',
  imports: [ZardIconComponent, RouterLink, TranslateModule, BosiToolPreferencesComponent],
  providers: [BosiFacade],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="relative min-h-full">
      <a
        routerLink="/explore"
        [queryParams]="{ tab: 'skills' }"
        class="inline-flex cursor-pointer items-center gap-1 rounded-md px-1 py-1 text-sm font-medium text-text-secondary transition-colors hover:bg-hover-bg hover:text-text-primary"
      >
        <z-icon zType="huge-chevron-left" class="inline-flex size-[1em] text-xl" aria-hidden="true" />
        {{ 'XP.Explore.AllSkillsTitle' | translate: { Default: 'All skills' } }}
      </a>

      <xp-bosi-tool-preferences class="mt-4 block min-w-0" [skillsOnly]="true" />
    </section>
  `,
  styles: `
    :host {
      display: block;
      flex: 1 1 auto;
      width: 100%;
      min-width: 0;
      min-height: 100%;
    }
  `
})
export class BosiWorkspaceSkillsPageComponent {}

import { ZardIconComponent } from '@xpert-ai/headless-ui'
import { CdkMenuModule } from '@angular/cdk/menu'
import { Component, inject } from '@angular/core'
import { RouterModule } from '@angular/router'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { LanguagesEnum } from '../@core/types'
import { injectLanguage } from '../@core'

@Component({
  standalone: true,
  imports: [ZardIconComponent, RouterModule, CdkMenuModule, TranslateModule],
  selector: 'xp-onboarding',
  template: `
    <router-outlet></router-outlet>
    <button
      class="absolute right-6 top-10 z-20 inline-flex -translate-y-1/2 items-center justify-center rounded-lg border border-divider-regular bg-components-card-bg px-[10px] py-[6px] text-[13px] font-medium text-text-primary shadow-sm transition-colors hover:bg-hover-bg"
      type="button"
      [cdkMenuTriggerFor]="languageMenu"
    >
      <z-icon zType="huge-globe" aria-hidden="true" class="w-5 h-5 mr-1" />
      {{ 'XP.Languages.' + currentLanguage() | translate: { Default: currentLanguage() } }}
    </button>

    <ng-template #languageMenu>
      <div cdkMenu class="cdk-menu__medium">
        @for (language of Languages; track language) {
          <div cdkMenuItem [class.active]="language === currentLanguage()" (click)="selectLang(language)">
            {{ 'XP.Languages.' + language | translate: { Default: language } }}
          </div>
        }
      </div>
    </ng-template>
  `,
  styles: [
    `
      :host {
        position: relative;
        display: flex;
        width: 100%;
        height: 100%;
        background-color: var(--background);
        color: var(--foreground);
      }
    `
  ]
})
export class OnboardingComponent {
  private translate = inject(TranslateService)
  readonly currentLanguage = injectLanguage()

  Languages = Object.values(LanguagesEnum).filter((lang) => lang !== LanguagesEnum.Chinese)

  selectLang(selectLang: LanguagesEnum) {
    this.translate.use(selectLang)
  }
}

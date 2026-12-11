import { CdkMenuModule } from '@angular/cdk/menu'
import { Component, inject } from '@angular/core'
import { RouterModule } from '@angular/router'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { LanguagesEnum } from '../@core/types'
import { injectLanguage } from '../@core'

@Component({
  standalone: true,
  imports: [RouterModule, CdkMenuModule, TranslateModule],
  selector: 'xp-onboarding',
  template: `
    <router-outlet></router-outlet>
    <button
      class="absolute right-6 top-10 z-20 inline-flex -translate-y-1/2 items-center justify-center rounded-lg border border-divider-regular bg-components-card-bg px-[10px] py-[6px] text-[13px] font-medium text-text-primary shadow-sm transition-colors hover:bg-hover-bg"
      type="button"
      [cdkMenuTriggerFor]="languageMenu"
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        fill="none"
        viewBox="0 0 24 24"
        stroke-width="1.5"
        stroke="currentColor"
        aria-hidden="true"
        class="w-5 h-5 mr-1"
      >
        <path
          stroke-linecap="round"
          stroke-linejoin="round"
          d="M12 21a9.004 9.004 0 008.716-6.747M12 21a9.004 9.004 0 01-8.716-6.747M12 21c2.485 0 4.5-4.03 4.5-9S14.485 3 12 3m0 18c-2.485 0-4.5-4.03-4.5-9S9.515 3 12 3m0 0a8.997 8.997 0 017.843 4.582M12 3a8.997 8.997 0 00-7.843 4.582m15.686 0A11.953 11.953 0 0112 10.5c-2.998 0-5.74-1.1-7.843-2.918m15.686 0A8.959 8.959 0 0121 12c0 .778-.099 1.533-.284 2.253m0 0A17.919 17.919 0 0112 16.5c-3.162 0-6.133-.815-8.716-2.247m0 0A9.015 9.015 0 013 12c0-1.605.42-3.113 1.157-4.418"
        ></path>
      </svg>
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

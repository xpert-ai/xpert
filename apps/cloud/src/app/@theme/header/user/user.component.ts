import { AiFeatureEnum, RequestScopeLevel } from '@xpert-ai/contracts'
import {
  OverlayAnimation1,
  ThemesEnum,
  ZardBadgeComponent,
  ZardDividerComponent,
  ZardIconComponent,
  ZardMenuItemDirective
} from '@xpert-ai/headless-ui'
import { UserNotificationsService } from '../../../@core/services/user-notifications.service'
import { Dialog } from '@angular/cdk/dialog'
import { CdkMenuModule } from '@angular/cdk/menu'

import { Component, computed, effect, inject, input, output, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { FormsModule } from '@angular/forms'
import { Router } from '@angular/router'
import { I18nService } from '@cloud/app/@shared/i18n'
import { environment } from '@cloud/environments/environment'
import { LanguagesEnum, UsersService } from '@cloud/app/@core/state'
import { TranslateModule } from '@ngx-translate/core'
import {
  AIPermissionsEnum,
  getErrorMessage,
  injectHelpWebsite,
  injectToastr,
  IUser,
  LANGUAGES,
  MembershipService,
  Store
} from '../../../@core'
import { UserPipe } from '../../../@shared/pipes'
import { UserProfileInlineComponent } from '../../../@shared/user'
import { AppService } from '../../../app.service'
import { HeaderAboutComponent } from '../about/about.component'

const THEMES = [
  {
    key: 'default',
    caption: 'System',
    icon: 'huge-monitor'
  },
  {
    key: 'light',
    caption: 'Light',
    icon: 'huge-sun'
  },
  {
    key: 'dark',
    caption: 'Dark',
    icon: 'huge-moon'
  }
] as const

@Component({
  standalone: true,
  imports: [
    ZardBadgeComponent,
    ZardDividerComponent,
    ZardIconComponent,
    ZardMenuItemDirective,
    FormsModule,
    CdkMenuModule,
    TranslateModule,
    UserPipe,
    UserProfileInlineComponent
  ],
  selector: 'xp-header-user',
  templateUrl: './user.component.html',
  styleUrl: './user.component.scss',
  animations: [OverlayAnimation1]
})
export class HeaderUserComponent {
  readonly notifications = inject(UserNotificationsService)
  languages = LANGUAGES
  ThemesEnum = ThemesEnum
  Version = environment.version

  readonly store = inject(Store)
  readonly appService = inject(AppService)
  readonly userService = inject(UsersService)
  readonly router = inject(Router)
  readonly #i18n = inject(I18nService)
  readonly #dialog = inject(Dialog)
  readonly #toastr = injectToastr()
  readonly #membership = inject(MembershipService)
  readonly helpWebsite = injectHelpWebsite()

  // Inputs
  readonly user = input<IUser>()
  readonly compact = input(false)
  readonly menuPlacement = input<'sidebar' | 'header'>('sidebar')
  readonly avatarImageFailed = signal(false)
  readonly fullWidth = input(false)
  readonly sidebar = input(false)

  readonly entryGuideClick = output<void>()

  // States
  readonly preferredTheme$ = toSignal(this.store.preferredTheme$)
  readonly preferredThemeIcon$ = computed(() => THEMES.find((item) => item.key === this.preferredTheme$())?.icon)

  readonly userSignal = toSignal(this.store.user$)
  readonly language$ = toSignal(this.appService.preferredLanguage$)
  readonly hasActiveMembership = toSignal(this.#membership.hasActiveMembershipInScope(), { initialValue: false })

  readonly themesT$ = toSignal(this.#i18n.stream('XP.Themes'))

  readonly themeOptions$ = computed(() => {
    const translate = this.themesT$()
    return THEMES.map((item) => ({
      ...item,
      caption: translate[item.caption] ?? item.caption
    }))
  })

  readonly langLabel = computed(() => LANGUAGES.find((_) => _.value === this.language$())?.label)
  readonly themeLabel = computed(
    () => this.themeOptions$().find((_) => _.key === (this.preferredTheme$() ?? ThemesEnum.default))?.caption
  )

  private readonly rolePermissions = toSignal(this.store.userRolePermissions$)
  readonly activeScope = toSignal(this.store.selectActiveScope())
  readonly canUseEntryGuide = computed(
    () => this.activeScope()?.level === RequestScopeLevel.ORGANIZATION && !!this.userSignal()?.id
  )
  readonly canManageOrganizationApplications = computed(() => {
    this.rolePermissions()
    return this.canUseEntryGuide() && this.store.hasPermission(AIPermissionsEnum.APPLICATION_INSTALL)
  })
  openOrganizationApplications() {
    if (!this.store.hasFeatureEnabled(AiFeatureEnum.FEATURE_XPERT_MARKETPLACE)) {
      return this.router.navigate(['/organization/setup'], { queryParams: { task: 'applications' } })
    }
    return this.router.navigate(['/explore'], {
      queryParams: { tab: 'agent-square', catalog: 'applications', installationScope: 'organization' }
    })
  }

  readonly firstLetter = computed(() => new UserPipe().transform(this.user())?.[0].toUpperCase())

  constructor() {
    effect(() => {
      this.user()
      this.avatarImageFailed.set(false)
    })
  }

  onLanguageSelect(language: string): void {
    this.#i18n.changeLanguage(language)
    this.userService.updateMe({ preferredLanguage: language as LanguagesEnum }).subscribe({
      next: (user) => {
        this.store.user = {
          ...this.store.user,
          preferredLanguage: user.preferredLanguage
        }
      },
      error: (err) => {
        this.#toastr.error(getErrorMessage(err))
      }
    })
  }
  onThemeSelect(mode: string): void {
    this.store.preferredTheme = mode
  }
  onProfile() {
    this.router.navigate(['/settings/account'])
  }

  onUsageBilling() {
    this.router.navigate(['/settings/account/billing'])
  }

  onAbout() {
    this.#dialog.open(HeaderAboutComponent, {
      backdropClass: 'backdrop-blur-xs-black',
      panelClass: 'xp-overlay-pane-dialog',
      maxWidth: 'calc(100vw - 32px)'
    })
  }

  onEntryGuideClick() {
    this.entryGuideClick.emit()
  }

  onLogoutClick(): void {
    this.router.navigate(['/auth/logout'])
  }
}

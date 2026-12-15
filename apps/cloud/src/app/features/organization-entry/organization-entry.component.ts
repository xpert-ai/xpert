import { Component, DestroyRef, effect, inject, signal, untracked } from '@angular/core'
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop'
import { ActivatedRoute, NavigationEnd, Router, RouterOutlet } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { ZardButtonComponent } from '@xpert-ai/headless-ui'
import { AiFeatureEnum, PersonalBosiOnboardingProgress, RequestScopeLevel } from '@xpert-ai/contracts'
import { Store, getErrorMessage } from '@cloud/app/@core'
import { OrganizationEntryOnboardingService } from '@cloud/app/@core/services/organization-entry-onboarding.service'
import {
  entryOnboardingReturnUrl,
  nextOrganizationEntryTask
} from '@cloud/app/@core/services/organization-entry-onboarding'
import { ApplicationSetupNavigation } from '@cloud/app/@shared/applications/application-setup-navigation'

@Component({
  standalone: true,
  selector: 'xp-organization-entry',
  host: { class: 'flex h-full min-h-0 w-full min-w-0 flex-col overflow-y-auto bg-background' },
  imports: [TranslateModule, ZardButtonComponent, RouterOutlet],
  template: `
    @if (entry.context(); as context) {
      @if (error()) {
        <div
          role="alert"
          class="mx-auto flex w-full max-w-3xl flex-wrap items-center gap-3 px-6 py-4 text-sm text-destructive"
        >
          <span>{{ error() }}</span>
          <button z-button zType="outline" [zDisabled]="busy()" (click)="load()">
            {{ 'XP.ACTIONS.Retry' | translate }}
          </button>
        </div>
      }
      <router-outlet />
    }
    @if (loading() && !entry.context()) {
      <p role="status" class="p-8 text-center text-sm text-muted-foreground">
        {{ 'XP.EntryOnboarding.Loading' | translate }}
      </p>
    }
    @if (error() && !entry.context()) {
      <div role="alert" class="p-8 text-center">
        <p>{{ error() }}</p>
        <button z-button class="mt-4" (click)="load()">{{ 'XP.ACTIONS.Retry' | translate }}</button>
      </div>
    }
  `
})
export class OrganizationEntryComponent {
  readonly entry = inject(OrganizationEntryOnboardingService)
  readonly #store = inject(Store)
  readonly #router = inject(Router)
  readonly #route = inject(ActivatedRoute)
  readonly #destroy = inject(DestroyRef)
  readonly #scope = toSignal(this.#store.selectActiveScope())
  readonly #user = toSignal(this.#store.user$)
  readonly task = signal<'applications' | 'bosi' | null>(null)
  readonly loading = signal(true)
  readonly busy = signal(false)
  readonly error = signal('')
  #scopeKey: string | undefined
  #epoch = 0
  #loadVersion = 0
  readonly saveBosiDraft = (progress: PersonalBosiOnboardingProgress) => this.entry.saveBosi(progress)
  readonly applicationNavigation: ApplicationSetupNavigation = {
    current: () => this.entry.context()?.applications?.currentApplication ?? null,
    busy: () => this.busy(),
    completed: () => this.entry.context()?.applications?.status === 'completed',
    select: (app) =>
      this.act(async () => {
        await this.entry.saveApplications(this.entry.context()?.applications?.selectedApplications ?? [], app)
      }),
    finish: (applications) =>
      this.act(async () => {
        if (!this.applicationNavigation.completed()) {
          await this.entry.saveApplications(applications, this.applicationNavigation.current())
        }
        await this.entry.completeApplications()
        await this.advance()
      }),
    defer: () =>
      this.act(async () => {
        await this.entry.defer('applications')
        await this.advance()
      })
  }

  constructor() {
    effect(() => {
      const scope = this.#scope()
      const user = this.#user()
      const key = JSON.stringify([
        user?.tenantId,
        user?.id,
        scope?.level,
        scope?.level === RequestScopeLevel.ORGANIZATION ? scope.organizationId : null
      ])
      untracked(() => {
        // Profile/permission hydration can emit the same account again; retain its mounted forms.
        if (key !== this.#scopeKey) {
          this.#scopeKey = key
          this.#epoch++
          this.busy.set(false)
          this.task.set(null)
        }
        void this.load()
      })
    })
    this.#router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (
        event instanceof NavigationEnd &&
        event.urlAfterRedirects.startsWith('/organization/setup') &&
        !this.loading()
      )
        void this.load()
    })
    this.#destroy.onDestroy(() => this.#epoch++)
  }

  private bosiEnabled() {
    return (
      this.#store.hasFeatureEnabled(AiFeatureEnum.FEATURE_XPERT) &&
      this.#store.hasFeatureEnabled(AiFeatureEnum.FEATURE_XPERT_BOSI)
    )
  }

  async load(advancing = false) {
    const epoch = this.#epoch
    const version = ++this.#loadVersion
    this.loading.set(true)
    this.error.set('')
    try {
      const context = await this.entry.refresh(true)
      if (this.#destroy.destroyed || epoch !== this.#epoch || version !== this.#loadVersion) return
      if (!context) {
        await this.#router.navigate(['/chat'])
        return
      }
      const manual = !advancing && this.#route.snapshot.queryParamMap.get('task') === 'applications'
      const task =
        manual && context.enabled && context.canManageApplications
          ? 'applications'
          : nextOrganizationEntryTask(context, this.bosiEnabled())
      this.task.set(task === 'applications' || task === 'bosi' ? task : null)
      if (task === 'applications' || task === 'bosi') {
        if (
          this.#route.snapshot.firstChild?.routeConfig?.path !== task ||
          (this.#route.snapshot.queryParamMap.has('task') && !manual)
        ) {
          await this.#router.navigate([task], {
            relativeTo: this.#route,
            queryParams: {
              returnUrl: entryOnboardingReturnUrl(this.#route.snapshot.queryParamMap.get('returnUrl')),
              ...(manual ? { task: 'applications' } : {})
            },
            replaceUrl: true
          })
        }
      } else if (task === 'menu')
        await this.#router.navigate(['/chat'], {
          queryParams: {
            onboardingReturn: entryOnboardingReturnUrl(this.#route.snapshot.queryParamMap.get('returnUrl'))
          }
        })
      else
        await this.#router.navigateByUrl(entryOnboardingReturnUrl(this.#route.snapshot.queryParamMap.get('returnUrl')))
    } catch (error) {
      if (epoch === this.#epoch && version === this.#loadVersion) this.error.set(getErrorMessage(error))
    } finally {
      if (epoch === this.#epoch && version === this.#loadVersion) this.loading.set(false)
    }
  }

  async advance() {
    await this.load(true)
  }

  private async act(action: () => Promise<void>) {
    if (this.busy()) return
    const epoch = this.#epoch
    this.busy.set(true)
    this.error.set('')
    try {
      await action()
    } finally {
      if (epoch === this.#epoch) this.busy.set(false)
    }
  }

  async deferBosi() {
    const epoch = this.#epoch
    try {
      await this.act(async () => {
        await this.entry.defer('bosi')
        await this.advance()
      })
    } catch (error) {
      // Application actions display their own errors. Personal deferral has no child error handler.
      if (epoch === this.#epoch) this.error.set(getErrorMessage(error))
    }
  }
}

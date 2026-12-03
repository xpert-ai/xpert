import { Dialog, DialogRef } from '@angular/cdk/dialog'
import { CommonModule } from '@angular/common'
import { Component, computed, DestroyRef, effect, inject, Injector, OnDestroy, signal, untracked } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { ActivatedRoute, Router, RouterModule } from '@angular/router'
import { catchError, firstValueFrom, of } from 'rxjs'
import { XpertAPIService, XpertTypeEnum } from '../../../@core'
import { shouldCreateClawXpertAfterEntryOnboarding } from '../../features-onboarding'
import { ClawXpertFacade } from './clawxpert.facade'
import { TranslateModule } from '@ngx-translate/core'
import { ClawXpertBindingWizardComponent } from './clawxpert-binding-wizard.component'
import { ClawXpertSetupWizardComponent } from './clawxpert-setup-wizard.component'
import { ClawXpertConversationPaneComponent } from './clawxpert-conversation-pane.component'
import { clawXpertConversationScope } from './clawxpert-conversation-scope'
import type { ClawXpertConversationScope } from '@xpert-ai/contracts'
import { ZardButtonComponent } from '@xpert-ai/headless-ui'
import { ClawXpertOrganizationPromptComponent } from './clawxpert-organization-prompt.component'

const ENTRY_ONBOARDING_QUERY_VALUE = 'clawxpert'

@Component({
  standalone: true,
  selector: 'xp-clawxpert',
  imports: [
    CommonModule,
    RouterModule,
    TranslateModule,
    ClawXpertBindingWizardComponent,
    ClawXpertConversationPaneComponent,
    ClawXpertOrganizationPromptComponent,
    ZardButtonComponent
  ],
  template: `
    <div class="h-full overflow-hidden">
      @if (!facade.organizationId()) {
        @if (entryOnboardingRequested()) {
          <xp-clawxpert-organization-prompt
            class="block h-full overflow-y-auto"
            (cancelled)="cancelEntryOnboarding()"
          />
        } @else {
          <p role="status" class="p-8 text-center text-text-secondary">
            {{ 'XP.Chat.ClawXpert.OrganizationRequired' | translate }}
          </p>
        }
      } @else if (entryOnboardingRequested()) {
        <div class="flex flex-wrap items-center justify-center gap-2 p-4">
          @if (entryOnboardingCheck() === 'error') {
            <p role="alert" class="text-sm text-text-destructive">
              {{ 'XP.Chat.ClawXpert.OnboardingCheckFailed' | translate }}
            </p>
            <button z-button zType="outline" type="button" (click)="retryEntryOnboarding()">
              {{ 'XP.ACTIONS.Retry' | translate }}
            </button>
          } @else if (facade.viewState() === 'error') {
            <p role="alert" class="text-sm text-text-destructive">{{ 'XP.Chat.ClawXpert.LoadFailed' | translate }}</p>
          } @else {
            <p role="status" class="text-sm text-text-secondary">{{ 'XP.Chat.ClawXpert.Loading' | translate }}</p>
          }
          <button z-button zType="ghost" type="button" (click)="cancelEntryOnboarding()">
            {{ 'XP.Chat.ClawXpert.ExitOnboarding' | translate }}
          </button>
        </div>
      } @else if (facade.loading()) {
        <p role="status" class="p-8 text-center text-text-secondary">{{ 'XP.Chat.ClawXpert.Loading' | translate }}</p>
      } @else if (facade.viewState() === 'wizard') {
        <xp-clawxpert-binding-wizard class="block h-full" />
      } @else if (facade.viewState() === 'error') {
        <p role="alert" class="p-8 text-center text-text-secondary">{{ 'XP.Chat.ClawXpert.LoadFailed' | translate }}</p>
      }
      @for (scope of mountedScopes(); track scope) {
        @for (owner of conversationOwnerKeys(); track owner.key) {
          <xp-clawxpert-conversation-pane
            [scope]="scope"
            [style.display]="activeScope() === scope && facade.viewState() === 'ready' ? null : 'none'"
            [attr.inert]="activeScope() === scope && facade.viewState() === 'ready' ? null : ''"
            [attr.aria-hidden]="activeScope() === scope && facade.viewState() === 'ready' ? null : 'true'"
          />
        }
      }
      <router-outlet />
    </div>
  `
})
export class ClawXpertComponent implements OnDestroy {
  readonly #facade = inject(ClawXpertFacade)
  readonly facade = this.#facade
  readonly #dialog = inject(Dialog)
  readonly #destroyRef = inject(DestroyRef)
  readonly #injector = inject(Injector)
  readonly #route = inject(ActivatedRoute)
  readonly #router = inject(Router)
  readonly #xpertService = inject(XpertAPIService)
  readonly entryOnboardingRequested = signal(false)
  readonly entryOnboardingCheck = signal<'idle' | 'checking' | 'error'>('idle')
  readonly activeScope = computed(() => clawXpertConversationScope(this.#facade.currentUrl()))
  readonly mountedScopes = signal<ClawXpertConversationScope[]>([])
  readonly conversationOwnerKeys = computed(() => [
    {
      key: JSON.stringify([this.#facade.userId(), this.#facade.organizationId(), this.#facade.xpertId()])
    }
  ])
  #setupDialogRef: DialogRef<unknown, ClawXpertSetupWizardComponent> | null = null
  #entryOnboardingRequestId = 0

  constructor() {
    effect(() => {
      const scope = this.activeScope()
      if (scope) this.mountedScopes.update((scopes) => (scopes.includes(scope) ? scopes : [...scopes, scope]))
    })
    this.#route.queryParamMap.pipe(takeUntilDestroyed(this.#destroyRef)).subscribe((params) => {
      if (params.get('onboarding') !== ENTRY_ONBOARDING_QUERY_VALUE) {
        return
      }

      this.entryOnboardingRequested.set(true)
    })

    effect(() => {
      this.#facade.organizationId()
      this.#facade.userId()
      untracked(() => {
        this.#entryOnboardingRequestId++
        this.entryOnboardingCheck.set('idle')
        this.closeSetupDialog()
      })
    })

    effect(() => {
      const requested = this.entryOnboardingRequested()
      const organizationId = this.#facade.organizationId()
      const userId = this.#facade.userId()
      const loading = this.#facade.loading()
      const viewState = this.#facade.viewState()
      if (!requested || !organizationId || !userId || loading) return

      untracked(() => {
        if (this.#setupDialogRef) return
        if (viewState === 'ready') {
          this.cancelEntryOnboarding()
        } else if (viewState === 'wizard') {
          void this.handleEntryOnboardingRoute(organizationId, userId)
        }
      })
    })
  }

  ngOnDestroy() {
    this.#entryOnboardingRequestId++
    this.closeSetupDialog()
  }

  cancelEntryOnboarding() {
    this.#entryOnboardingRequestId++
    this.entryOnboardingRequested.set(false)
    this.entryOnboardingCheck.set('idle')
    this.closeSetupDialog()
    void this.clearEntryOnboardingQuery()
  }

  retryEntryOnboarding() {
    const organizationId = this.#facade.organizationId()
    const userId = this.#facade.userId()
    if (this.entryOnboardingRequested() && organizationId && userId && !this.#facade.loading()) {
      void this.handleEntryOnboardingRoute(organizationId, userId)
    }
  }

  private openSetupDialog() {
    if (this.#setupDialogRef) {
      return
    }

    const dialogRef = this.#dialog.open(ClawXpertSetupWizardComponent, {
      disableClose: true,
      backdropClass: 'backdrop-blur-xs-black',
      panelClass: 'xp-overlay-pane-dialog',
      maxWidth: 'calc(100vw - 2rem)',
      injector: this.#injector
    })
    this.#setupDialogRef = dialogRef
    dialogRef.closed.pipe(takeUntilDestroyed(this.#destroyRef)).subscribe(() => {
      if (this.#setupDialogRef !== dialogRef) return
      this.#setupDialogRef = null
      this.cancelEntryOnboarding()
    })
  }

  private closeSetupDialog() {
    if (!this.#setupDialogRef) {
      return
    }

    const dialogRef = this.#setupDialogRef
    this.#setupDialogRef = null
    dialogRef.close()
  }

  private async handleEntryOnboardingRoute(organizationId: string, userId: string) {
    const requestId = ++this.#entryOnboardingRequestId
    const isCurrent = () =>
      !this.#destroyRef.destroyed &&
      requestId === this.#entryOnboardingRequestId &&
      this.entryOnboardingRequested() &&
      organizationId === this.#facade.organizationId() &&
      userId === this.#facade.userId()
    this.entryOnboardingCheck.set('checking')
    try {
      const xpertCount = await this.loadEntryOnboardingXpertCount(organizationId, userId)
      if (!isCurrent()) return

      this.entryOnboardingCheck.set('idle')
      if (this.#facade.loading() || this.#facade.viewState() === 'error') return
      if (this.#facade.viewState() === 'ready') {
        this.cancelEntryOnboarding()
      } else if (xpertCount === null) {
        this.entryOnboardingCheck.set('error')
      } else if (shouldCreateClawXpertAfterEntryOnboarding(xpertCount)) {
        this.openSetupDialog()
        void this.clearEntryOnboardingQuery()
      } else {
        this.cancelEntryOnboarding()
      }
    } catch {
      if (isCurrent()) this.entryOnboardingCheck.set('error')
    }
  }

  private async loadEntryOnboardingXpertCount(organizationId: string, userId: string): Promise<number | null> {
    const result = await firstValueFrom(
      this.#xpertService
        .getMyAll({
          where: {
            createdById: userId,
            organizationId,
            type: XpertTypeEnum.Agent,
            latest: true
          },
          take: 1
        })
        .pipe(catchError(() => of(null)))
    )

    return result?.total ?? result?.items?.length ?? null
  }

  private clearEntryOnboardingQuery() {
    return this.#router.navigate([], {
      relativeTo: this.#route,
      queryParams: {
        onboarding: null
      },
      queryParamsHandling: 'merge',
      replaceUrl: true
    })
  }
}

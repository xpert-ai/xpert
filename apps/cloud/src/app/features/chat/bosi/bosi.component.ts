import { BosiService } from '@cloud/app/@core/services/bosi.service'
import {
  BosiOnboardingComponent,
  BosiOnboardingResult
} from '@cloud/app/@shared/xpert/bosi-onboarding/bosi-onboarding.component'
import { AssistantBindingService } from '@cloud/app/@core/services/assistant-binding.service'
import { Dialog, DialogRef } from '@angular/cdk/dialog'
import { CommonModule } from '@angular/common'
import { Component, computed, DestroyRef, effect, inject, Injector, OnDestroy, signal, untracked } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { ActivatedRoute, Router, RouterModule } from '@angular/router'
import { catchError, firstValueFrom, of } from 'rxjs'
import { XpertAPIService, XpertTypeEnum } from '../../../@core'
import { BosiFacade } from './bosi.facade'
import { TranslateModule } from '@ngx-translate/core'
import { BosiSetupWizardComponent } from './bosi-setup-wizard.component'
import { BosiConversationPaneComponent } from './bosi-conversation-pane.component'
import { bosiConversationScope } from './bosi-conversation-scope'
import type { BosiConversationScope } from '@xpert-ai/contracts'
import { ZardButtonComponent } from '@xpert-ai/headless-ui'
import { BosiOrganizationPromptComponent } from './bosi-organization-prompt.component'

const ENTRY_ONBOARDING_QUERY_VALUE = 'bosi'

@Component({
  standalone: true,
  selector: 'xp-bosi',
  imports: [
    CommonModule,
    BosiOnboardingComponent,
    RouterModule,
    TranslateModule,
    BosiConversationPaneComponent,
    BosiOrganizationPromptComponent,
    ZardButtonComponent
  ],
  template: `
    <div class="h-full overflow-hidden">
      @if (!facade.organizationId()) {
        <xp-bosi-organization-prompt class="block h-full overflow-y-auto" (cancelled)="exitOrganizationSelection()" />
      } @else if (entryOnboardingRequested()) {
        <div class="flex flex-wrap items-center justify-center gap-2 p-4">
          @if (entryOnboardingCheck() === 'error') {
            <p role="alert" class="text-sm text-text-destructive">
              {{ 'XP.Chat.Bosi.OnboardingCheckFailed' | translate }}
            </p>
            <button z-button zType="outline" type="button" (click)="retryEntryOnboarding()">
              {{ 'XP.ACTIONS.Retry' | translate }}
            </button>
          } @else if (facade.viewState() === 'error') {
            <p role="alert" class="text-sm text-text-destructive">{{ 'XP.Chat.Bosi.LoadFailed' | translate }}</p>
          } @else {
            <p role="status" class="text-sm text-text-secondary">{{ 'XP.Chat.Bosi.Loading' | translate }}</p>
          }
          <button z-button zType="ghost" type="button" (click)="cancelEntryOnboarding()">
            {{ 'XP.Chat.Bosi.ExitOnboarding' | translate }}
          </button>
        </div>
      } @else if (facade.loading()) {
        <p role="status" class="p-8 text-center text-text-secondary">{{ 'XP.Chat.Bosi.Loading' | translate }}</p>
      } @else if (facade.viewState() === 'wizard') {
        <xp-bosi-onboarding (completed)="finishOnboarding($event)" />
      } @else if (facade.viewState() === 'error') {
        <p role="alert" class="p-8 text-center text-text-secondary">{{ 'XP.Chat.Bosi.LoadFailed' | translate }}</p>
      }
      @for (scope of mountedScopes(); track scope) {
        @for (owner of conversationOwnerKeys(); track owner.key) {
          <xp-bosi-conversation-pane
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
export class BosiComponent implements OnDestroy {
  private readonly bootstrap = inject(BosiService)
  private checkedBootstrapScope = ''
  private readonly bindings = inject(AssistantBindingService)
  async finishOnboarding(result: BosiOnboardingResult) {
    this.bindings.refreshPersonalBinding()
    await this.#router.navigate(result.threadId ? ['/chat/bosi/assistant', result.threadId] : ['/chat/bosi/c'])
  }
  readonly #facade = inject(BosiFacade)
  readonly facade = this.#facade
  readonly #dialog = inject(Dialog)
  readonly #destroyRef = inject(DestroyRef)
  readonly #injector = inject(Injector)
  readonly #route = inject(ActivatedRoute)
  readonly #router = inject(Router)
  readonly #xpertService = inject(XpertAPIService)
  readonly entryOnboardingRequested = signal(false)
  readonly entryOnboardingCheck = signal<'idle' | 'checking' | 'error'>('idle')
  readonly activeScope = computed(() => bosiConversationScope(this.#facade.currentUrl()))
  readonly mountedScopes = signal<BosiConversationScope[]>([])
  readonly conversationOwnerKeys = computed(() => [
    {
      key: JSON.stringify([this.#facade.userId(), this.#facade.organizationId(), this.#facade.xpertId()])
    }
  ])
  #setupDialogRef: DialogRef<unknown, BosiSetupWizardComponent> | null = null
  #entryOnboardingRequestId = 0

  constructor() {
    effect(() => {
      const userId = this.#facade.userId(),
        organizationId = this.#facade.organizationId()
      const assistantId = this.#facade.xpertId()
      if (!userId || !organizationId || !assistantId || this.#facade.loading() || this.#facade.viewState() !== 'ready')
        return
      const scope = JSON.stringify([userId, organizationId, assistantId])
      if (scope === this.checkedBootstrapScope) return
      this.checkedBootstrapScope = scope
      void this.bootstrap
        .setup()
        .then((setup) => {
          if (
            this.#destroyRef.destroyed ||
            scope !== JSON.stringify([this.#facade.userId(), this.#facade.organizationId(), this.#facade.xpertId()])
          )
            return
          if (setup.assistantId === assistantId && setup.progress && setup.progress.phase !== 'ready')
            this.openSetupDialog()
        })
        .catch(() => {
          this.checkedBootstrapScope = ''
        })
    })
    effect(() => {
      const scope = this.activeScope()
      if (scope) this.mountedScopes.update((scopes) => (scopes.includes(scope) ? scopes : [...scopes, scope]))
    })
    this.#route.queryParamMap.pipe(takeUntilDestroyed(this.#destroyRef)).subscribe((params) => {
      if (![ENTRY_ONBOARDING_QUERY_VALUE, 'clawxpert'].includes(params.get('onboarding'))) {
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
        this.checkedBootstrapScope = ''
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

  exitOrganizationSelection() {
    this.cancelEntryOnboarding()
    void this.#router.navigate(['/chat'])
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

    const dialogRef = this.#dialog.open(BosiSetupWizardComponent, {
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
      } else {
        // An explicit setup link must also work after other applications have created assistants.
        this.openSetupDialog()
        void this.clearEntryOnboardingQuery()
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
        onboarding: null,
        workspaceDataScope: null
      },
      queryParamsHandling: 'merge',
      replaceUrl: true
    })
  }
}

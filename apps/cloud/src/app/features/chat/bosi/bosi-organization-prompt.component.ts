import { Dialog, DialogRef } from '@angular/cdk/dialog'
import { Component, computed, DestroyRef, inject, output, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { TranslateModule } from '@ngx-translate/core'
import { ZardButtonComponent } from '@xpert-ai/headless-ui'
import { firstValueFrom } from 'rxjs'
import {
  getErrorMessage,
  IOrganizationCreateInput,
  OrganizationsService,
  PermissionsEnum,
  RequestScopeLevel,
  ScopeService,
  Store
} from '../../../@core'
import { OrganizationSelectorComponent } from '../../../@theme/header/organization-selector/organization-selector.component'

@Component({
  selector: 'xp-bosi-organization-prompt',
  standalone: true,
  imports: [TranslateModule, ZardButtonComponent, OrganizationSelectorComponent],
  template: `
    <section class="mx-auto flex min-h-full max-w-xl flex-col items-center justify-center gap-4 p-4 text-center sm:p-8">
      <h2 class="text-lg font-semibold text-text-primary">
        {{ 'XP.Chat.Bosi.OrganizationRequired' | translate }}
      </h2>
      <p class="text-sm text-text-secondary">
        {{ 'XP.Chat.Bosi.OnboardingOrganizationDesc' | translate }}
      </p>
      <xp-organization-selector variant="breadcrumb" />
      <p class="text-sm text-text-secondary">
        {{
          (canCreateOrganization() ? 'XP.Chat.Bosi.CreateOrganizationHint' : 'XP.Chat.Bosi.JoinOrganizationHint')
            | translate
        }}
      </p>
      @if (errorMessage()) {
        <p role="alert" class="text-sm text-text-destructive">{{ errorMessage() }}</p>
      }
      <div class="flex flex-wrap items-center justify-center gap-2">
        @if (canCreateOrganization()) {
          <button
            z-button
            type="button"
            [zLoading]="creatingOrganization()"
            [disabled]="creatingOrganization()"
            (click)="createOrganization()"
          >
            {{ 'XP.Chat.Bosi.CreateOrganization' | translate }}
          </button>
        }
        <button z-button zType="ghost" type="button" [disabled]="creatingOrganization()" (click)="cancelled.emit()">
          {{ 'XP.Chat.Bosi.ExitOnboarding' | translate }}
        </button>
      </div>
    </section>
  `
})
export class BosiOrganizationPromptComponent {
  readonly #store = inject(Store)
  readonly #scope = inject(ScopeService)
  readonly #organizations = inject(OrganizationsService)
  readonly #dialog = inject(Dialog)
  readonly #destroyRef = inject(DestroyRef)
  readonly #permissions = toSignal(this.#store.userRolePermissions$)
  readonly cancelled = output<void>()
  readonly creatingOrganization = signal(false)
  readonly errorMessage = signal<string | null>(null)
  readonly canCreateOrganization = computed(() => {
    this.#permissions()
    return (
      this.#scope.activeScope().level === RequestScopeLevel.TENANT &&
      this.#store.hasPermission(PermissionsEnum.ALL_ORG_EDIT)
    )
  })
  #creationDialog: DialogRef<IOrganizationCreateInput> | null = null

  constructor() {
    this.#destroyRef.onDestroy(() => this.#creationDialog?.close())
  }

  async createOrganization() {
    if (!this.canCreateOrganization() || this.creatingOrganization()) return
    const userId = this.#store.userId
    const tenantId = this.#store.user?.tenantId
    const isCurrent = () =>
      !this.#destroyRef.destroyed &&
      this.#store.userId === userId &&
      this.#store.user?.tenantId === tenantId &&
      this.#scope.activeScope().level === RequestScopeLevel.TENANT
    this.creatingOrganization.set(true)
    this.errorMessage.set(null)
    try {
      const { OrganizationMutationComponent } =
        await import('../../setting/organizations/organization-mutation/organization-mutation.component')
      if (!isCurrent()) return
      this.#creationDialog = this.#dialog.open<IOrganizationCreateInput>(OrganizationMutationComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 2rem)'
      })
      const input = await firstValueFrom(this.#creationDialog.closed)
      this.#creationDialog = null
      if (!input || !isCurrent() || !this.canCreateOrganization()) return
      const organization = await firstValueFrom(this.#organizations.create(input))
      if (isCurrent()) await this.#scope.switchToOrganization(organization)
    } catch (error) {
      if (isCurrent()) this.errorMessage.set(getErrorMessage(error))
    } finally {
      this.creatingOrganization.set(false)
    }
  }
}

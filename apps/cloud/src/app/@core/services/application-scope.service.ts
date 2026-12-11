import { Dialog } from '@angular/cdk/dialog'
import { computed, inject, Injectable } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { RequestScopeLevel } from '@xpert-ai/contracts'
import { Store } from '../state'
import { ScopeService } from './scope.service'
import { firstValueFrom } from 'rxjs'
import type { ApplicationScopeSelection } from '@cloud/app/@shared/applications/application-scope-dialog.component'

/** Reuses the app's scope transition; selecting a scope never initializes resources. */
@Injectable({ providedIn: 'root' })
export class ApplicationScopeService {
  readonly #store = inject(Store)
  readonly #scope = inject(ScopeService)
  readonly #dialog = inject(Dialog)
  readonly #user = toSignal(this.#store.user$, { initialValue: this.#store.user })
  readonly activeScope = this.#scope.activeScope
  readonly isTenant = computed(() => this.activeScope().level === RequestScopeLevel.TENANT)
  readonly organizationName = computed(() => {
    this.activeScope()
    return this.#store.selectedOrganization?.name ?? ''
  })
  readonly key = computed(() => {
    const scope = this.activeScope()
    return `${this.#user()?.id}:${this.#user()?.tenantId}:${scope.level}:${scope.level === RequestScopeLevel.ORGANIZATION ? scope.organizationId : ''}`
  })

  async choose(organizationOnly = false) {
    const { ApplicationScopeDialogComponent } =
      await import('@cloud/app/@shared/applications/application-scope-dialog.component')
    const selection = await firstValueFrom(
      this.#dialog.open<ApplicationScopeSelection>(ApplicationScopeDialogComponent, {
        data: { allowTenant: !organizationOnly && this.#scope.canUseTenantScope(), autoSelectSingle: organizationOnly },
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 32px)'
      }).closed
    )
    if (!selection) return false
    return selection.kind === 'tenant'
      ? this.#scope.switchToTenant()
      : this.#scope.switchToOrganization(selection.organization)
  }
}

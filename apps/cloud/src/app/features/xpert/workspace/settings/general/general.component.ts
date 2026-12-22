import {
  XpDialogActionGroupDirective,
  ZardBadgeComponent,
  ZardSwitchComponent,
  ZardButtonComponent,
  ZardInputDirective,
  injectConfirmDelete,
  XpSpinComponent
} from '@xpert-ai/headless-ui'
import { CdkListboxModule } from '@angular/cdk/listbox'

import { DialogRef } from '@angular/cdk/dialog'
import { Router } from '@angular/router'
import { rxResource } from '@angular/core/rxjs-interop'
import { PluginApplicationService } from '@cloud/app/@core/services/plugin-application.service'
import { ApplicationScopeService } from '@cloud/app/@core/services/application-scope.service'
import { Component, computed, effect, inject, input, model, output, signal } from '@angular/core'
import { getXpertWorkspaceVisibility } from '@xpert-ai/contracts'
import { FormsModule } from '@angular/forms'

import { TranslateModule } from '@ngx-translate/core'
import { firstValueFrom } from 'rxjs'
import {
  getErrorMessage,
  IfAnimation,
  injectToastr,
  injectTranslate,
  injectWorkspaceService,
  IXpertWorkspace,
  TXpertWorkspaceVisibility
} from 'apps/cloud/src/app/@core'

@Component({
  selector: 'xp-workspace-settings-general',
  standalone: true,
  imports: [
    XpDialogActionGroupDirective,
    ZardBadgeComponent,
    ZardSwitchComponent,
    ZardButtonComponent,
    ZardInputDirective,
    FormsModule,
    CdkListboxModule,
    TranslateModule,
    XpSpinComponent
  ],
  templateUrl: './general.component.html',
  styleUrl: './general.component.scss',
  animations: [IfAnimation]
})
export class XpertWorkspaceSettingsGeneralComponent {
  private readonly dialog = inject(DialogRef, { optional: true })
  private readonly router = inject(Router)
  private readonly applications = inject(PluginApplicationService)
  private readonly scope = inject(ApplicationScopeService)
  readonly workspaceService = injectWorkspaceService()
  readonly #toastr = injectToastr()
  readonly confirmDel = injectConfirmDelete()
  readonly i18n = injectTranslate('XP.Xpert.Workspace')

  // Inputs
  readonly workspace = input<IXpertWorkspace>()

  // Outputs
  readonly deleted = output()
  readonly archived = output()
  readonly updated = output<IXpertWorkspace>()

  readonly name = model<string>()
  readonly shared = model(false)

  readonly loading = signal(false)
  readonly savedVisibility = signal<TXpertWorkspaceVisibility>('private')
  readonly isTenantWorkspace = computed(() => {
    const workspace = this.workspace()
    return !!workspace && !workspace.organizationId
  })
  readonly isApplicationWorkspace = computed(() => this.workspace()?.settings?.system?.kind === 'plugin-app')
  readonly canManageWorkspace = computed(() => this.workspaceService.canManage(this.workspace()))
  readonly owner = rxResource({
    params: () =>
      this.isApplicationWorkspace() && this.canManageWorkspace() && this.workspace()?.id
        ? { workspaceId: this.workspace().id, key: this.scope.key() }
        : undefined,
    stream: ({ params }) => this.applications.managementOwner(params.workspaceId)
  })

  async manageApplication() {
    const target = this.owner.hasValue() && this.owner.value()
    if (!target || !this.isApplicationWorkspace() || !this.canManageWorkspace()) return
    const { appName, pluginName, installationScope } = target
    if (
      await this.router.navigate(['/explore/apps', appName], { queryParams: { plugin: pluginName, installationScope } })
    ) {
      this.dialog?.close()
    }
  }
  readonly canEditVisibility = computed(() => !!this.workspace() && this.canManageWorkspace())
  readonly currentVisibility = computed(() => this.savedVisibility())

  constructor() {
    effect(() => {
      const workspace = this.workspace()
      if (workspace) {
        const visibility = getXpertWorkspaceVisibility(workspace)

        this.name.set(workspace.name)
        this.savedVisibility.set(visibility)
        this.shared.set(visibility !== 'private')
      }
    })
  }

  async update() {
    const workspace = this.workspace()
    if (!workspace?.id || !this.canManageWorkspace() || this.loading()) {
      return
    }

    this.loading.set(true)
    try {
      let updatedWorkspace = workspace
      if (this.name() !== workspace.name) {
        await firstValueFrom(
          this.workspaceService.update(workspace.id, {
            name: this.name()
          })
        )
      }

      const visibility: TXpertWorkspaceVisibility = this.shared()
        ? this.isTenantWorkspace()
          ? 'tenant-shared'
          : 'organization-shared'
        : 'private'
      if (this.canEditVisibility() && visibility !== this.currentVisibility()) {
        updatedWorkspace = await firstValueFrom(this.workspaceService.updateVisibility(workspace.id, visibility))
        const updatedVisibility = getXpertWorkspaceVisibility(updatedWorkspace)
        this.savedVisibility.set(updatedVisibility)
        this.shared.set(updatedVisibility !== 'private')
      }

      this.workspaceService.refresh()
      this.updated.emit(updatedWorkspace)
      this.#toastr.success('XP.Messages.UpdatedSuccessfully', { Default: 'Updated successfully' })
    } catch (error) {
      this.#toastr.error(getErrorMessage(error))
    } finally {
      this.loading.set(false)
    }
  }

  archive() {
    this.loading.set(true)
    this.confirmDel(
      {
        value: this.workspace().name,
        title: this.i18n()?.ArchiveWorkspace || 'Archive Workspace',
        information: this.i18n()?.ArchiveWorkspaceInfo || 'Things in the workspace will no longer be available'
      },
      this.workspaceService.archive(this.workspace().id)
    ).subscribe({
      next: () => {
        this.archived.emit()
        this.#toastr.success('XP.Messages.ArchivedSuccessfully', { Default: 'Archived successfully' })
      },
      error: (error) => {
        this.loading.set(false)
        this.#toastr.error(getErrorMessage(error))
      },
      complete: () => {
        this.loading.set(false)
      }
    })
  }

  delete() {
    if (this.isApplicationWorkspace()) return
    this.loading.set(true)
    this.confirmDel(
      {
        value: this.workspace().name,
        information:
          this.i18n()?.ConfirmDelWorkspace || 'The experts and toolsets contained in the workspace will be deleted.'
      },
      this.workspaceService.delete(this.workspace().id)
    ).subscribe({
      next: () => {
        this.deleted.emit()
        this.#toastr.success('XP.Messages.DeletedSuccessfully', { Default: 'Deleted successfully' })
      },
      error: (error) => {
        this.loading.set(false)
        this.#toastr.error(getErrorMessage(error))
      },
      complete: () => {
        this.loading.set(false)
      }
    })
  }
}

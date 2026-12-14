import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core'
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms'
import { TranslateModule } from '@ngx-translate/core'
import { RouterLink } from '@angular/router'
import {
  ZardButtonComponent,
  ZardIconComponent,
  ZardInputDirective,
  ZardSelectImports,
  XpDialogFrameImports
} from '@xpert-ai/headless-ui'
import type { ZardSelectValue } from '@xpert-ai/headless-ui'
import { createSecureUuid } from '@xpert-ai/plugin-sdk/browser'
import type { PipelineTemplateProjects, PipelineTemplateVersion } from '@xpert-ai/contracts'
import { PipelineTemplateManagementService } from '@cloud/app/@core/services/pipeline-template-management.service'
import { injectActiveScope } from '@cloud/app/@core/state'
import { getErrorMessage, injectToastr } from '@cloud/app/@core'

export interface PipelineWorkareaDialogData {
  mode: 'copy' | 'publish'
  /** Source template version; required for copying. */
  item?: PipelineTemplateVersion
  title?: string
}

/** Copies a template into a project workarea or publishes a workarea directory as a template package. */
@Component({
  standalone: true,
  selector: 'xp-pipeline-workarea-dialog',
  imports: [
    ReactiveFormsModule,
    TranslateModule,
    RouterLink,
    ZardButtonComponent,
    ZardIconComponent,
    ZardInputDirective,
    ZardSelectImports,
    ...XpDialogFrameImports
  ],
  templateUrl: './pipeline-workarea-dialog.component.html'
})
export class PipelineWorkareaDialogComponent {
  private readonly api = inject(PipelineTemplateManagementService)
  private readonly scope = injectActiveScope()
  private readonly toastr = injectToastr()
  private readonly dialogRef = inject<DialogRef<boolean>>(DialogRef)
  readonly data = inject<PipelineWorkareaDialogData>(DIALOG_DATA)
  readonly destinations = signal<PipelineTemplateProjects>({ projects: [], usages: [] })
  readonly projectId = signal('')
  readonly xpertId = signal('')
  readonly busy = signal(false)
  readonly error = signal('')
  readonly result = signal('')
  private published = false
  private scopeChanged = false
  private generation = 0
  private operationGeneration = 0
  readonly project = computed(() => this.destinations().projects.find((p) => p.id === this.projectId()))
  readonly value = (value: ZardSelectValue | ZardSelectValue[]) => (typeof value === 'string' ? value : '')
  readonly form = new FormGroup({
    directory: new FormControl('sops/custom', {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(/^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[^\\]+$/)]
    }),
    requestId: new FormControl(createSecureUuid(), {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i)]
    })
  })

  constructor() {
    effect(() => {
      this.scope()
      untracked(() => {
        this.generation++
        this.operationGeneration++
        this.destinations.set({ projects: [], usages: [] })
        this.projectId.set('')
        this.xpertId.set('')
        this.result.set('')
        this.busy.set(false)
        if (this.scopeChanged) this.dialogRef.close(this.published)
        this.scopeChanged = true
        void this.loadProjects()
      })
    })
    effect(() => {
      this.dialogRef.disableClose = this.busy()
    })
    inject(DestroyRef).onDestroy(() => {
      this.generation++
      this.operationGeneration++
    })
  }
  private async loadProjects() {
    const generation = this.generation
    try {
      const destinations = await this.api.projects()
      if (generation === this.generation) this.destinations.set(destinations)
    } catch (e) {
      if (generation === this.generation) this.error.set(getErrorMessage(e))
    }
  }
  newRequest() {
    this.form.controls.requestId.setValue(createSecureUuid())
    this.result.set('')
  }
  chooseProject(id: string) {
    this.projectId.set(id)
    this.xpertId.set('')
    this.result.set('')
  }
  close() {
    if (!this.busy()) this.dialogRef.close(this.published)
  }
  async act(action: 'copy' | 'validate' | 'publish' | 'publication') {
    const item = this.data.item,
      generation = this.generation
    if (this.busy()) return
    const operation = ++this.operationGeneration
    const target = { projectId: this.projectId(), xpertId: this.xpertId() }
    if (
      !this.project()?.canManage ||
      !target.xpertId ||
      (action !== 'publication' && this.form.controls.directory.invalid) ||
      ((action === 'publish' || action === 'publication') && this.form.controls.requestId.invalid)
    ) {
      this.form.markAllAsTouched()
      return
    }
    this.busy.set(true)
    this.error.set('')
    try {
      let result: unknown
      if (action === 'copy') {
        if (!item?.enabled) return
        result = await this.api.copy({
          ...target,
          reference: item.reference,
          directory: this.form.controls.directory.value
        })
      } else
        result = await this.api.action(action, {
          ...target,
          ...(action !== 'publication' ? { directory: this.form.controls.directory.value } : {}),
          ...(action !== 'validate' ? { requestId: this.form.controls.requestId.value } : {})
        })
      if (generation !== this.generation) return
      this.result.set(JSON.stringify(result, null, 2))
      if (action === 'publish') this.published = true
    } catch (e) {
      if (generation === this.generation) {
        this.error.set(getErrorMessage(e))
        this.toastr.error(getErrorMessage(e))
      }
    } finally {
      if (operation === this.operationGeneration) this.busy.set(false)
    }
  }
}

import { Component, computed, inject, input } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { Store } from '@cloud/app/@core/state'
import { RETAINED_VIEW_TAB } from '@cloud/app/@shared/view-extension/renderers/remote-frame-layout'
import { XpertProjectTaskManagementComponent } from './project-task-management.component'
import { XpertProjectContentComponent } from './project-content.component'
import { XpertProjectFilesComponent } from './project-files.component'
import { XpertProjectConfigComponent } from './project-config.component'

// A defer block mounts once per scope. Keep the DOM attached on tab changes so the
// browser preserves each iframe, but discard all documents on an identity change.
@Component({
  standalone: true,
  selector: 'xp-project-view-tabs',
  providers: [{ provide: RETAINED_VIEW_TAB, useValue: true }],
  imports: [
    XpertProjectTaskManagementComponent,
    XpertProjectContentComponent,
    XpertProjectFilesComponent,
    XpertProjectConfigComponent
  ],
  host: { class: 'contents' },
  template: `
    @for (scope of scopes(); track scope.key) {
      @defer (when tasksActive()) {
        <div class="h-full min-h-0" [hidden]="!tasksActive()" [attr.inert]="tasksActive() ? null : ''">
          <xp-project-task-management
            [readOnly]="readOnly()"
            [active]="tasksActive()"
            [pipelineManagement]="path() === 'pipelines'"
          />
        </div>
      }
      @defer (when path() === 'library') {
        <div class="h-full min-h-0" [hidden]="path() !== 'library'" [attr.inert]="path() === 'library' ? null : ''">
          <xp-project-content [active]="path() === 'library'" />
        </div>
      }
      @defer (when path() === 'files') {
        <div class="h-full min-h-0" [hidden]="path() !== 'files'" [attr.inert]="path() === 'files' ? null : ''">
          <xp-project-files [readOnly]="readOnly()" [active]="path() === 'files'" />
        </div>
      }
      @defer (when path() === 'config') {
        <div class="h-full min-h-0" [hidden]="path() !== 'config'" [attr.inert]="path() === 'config' ? null : ''">
          <xp-project-config [readOnly]="readOnly()" [active]="path() === 'config'" />
        </div>
      }
    }
  `
})
export class ProjectViewTabsComponent {
  readonly readOnly = input(false)
  readonly projectId = input.required<string>()
  readonly path = input.required<string>()
  readonly tasksActive = computed(() => this.path() === 'timeline' || this.path() === 'pipelines')
  readonly #store = inject(Store)
  readonly #user = toSignal(this.#store.user$)
  readonly #org = toSignal(this.#store.selectedOrganization$)
  readonly scopes = computed(() => {
    if (this.readOnly()) return [{ key: this.projectId() }]
    const user = this.#user()
    return user?.id ? [{ key: JSON.stringify([user.tenantId, user.id, this.#org()?.id, this.projectId()]) }] : []
  })
}

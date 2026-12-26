import { Dialog } from '@angular/cdk/dialog'
import { Component, inject, input, Injector, linkedSignal, OnDestroy } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { ActivatedRoute, Router } from '@angular/router'
import { firstValueFrom, map } from 'rxjs'
import type { WorkbenchExtensionViewOpenRequest, XpertViewQuery } from '@xpert-ai/contracts'
import { ChatConversationService, Store, WorkbenchEntryNavigation, XpertProjectService } from '@cloud/app/@core'
import { ExtensionHostOutletComponent } from '@cloud/app/@shared/view-extension/extension-host-outlet.component'
import { ViewClientCommandRegistry } from '@cloud/app/@shared/view-extension/view-client-command-registry.service'
import { registerWorkbenchNavigationOpenCommand } from '../assistant/workbench-navigation-open-client-command'
import { XpertProjectExecutionResultDialogComponent } from './project-execution-result-dialog.component'
import { XpertProjectConversationDialogComponent } from './project-conversation-dialog.component'

@Component({
  standalone: true,
  selector: 'xp-project-task-management',
  imports: [ExtensionHostOutletComponent],
  host: { class: 'block h-full min-h-0' },
  template: `<xp-extension-host-outlet
    hostType="project"
    [hostId]="projectId()"
    [isolatedOrigin]="readOnly()"
    [active]="active()"
    [runtimeUserId]="readOnly() ? null : runtimeUserId()"
    slot="task.management"
    viewKey="platform.project-tasks__timeline"
    [query]="entryQuery()"
    [fillAvailableHeight]="true"
    mode="single-view"
  />`
})
export class XpertProjectTaskManagementComponent implements OnDestroy {
  readonly readOnly = input(false)
  readonly active = input(true)
  readonly pipelineManagement = input(false)
  private readonly store = inject(Store)
  readonly runtimeUserId = toSignal(this.store.user$.pipe(map((user) => user?.id ?? null)), { initialValue: null })
  private readonly route = inject(ActivatedRoute)
  private readonly router = inject(Router)
  private readonly focusQuery = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap
  })
  readonly entryQuery = linkedSignal<boolean, XpertViewQuery | null>({
    source: this.active,
    computation: (active, previous) => {
      // Other tabs' query parameters must not reinitialize a hidden pipeline.
      if (!active) return previous?.value ?? null
      if (!this.pipelineManagement()) return null
      return {
        parameters: {
          initialTab: 'pipeline',
          ...Object.fromEntries(
            ['pipelineInstanceId', 'pipelineRoundId', 'pipelineNodeId'].flatMap((key) => {
              const value = this.focusQuery()?.get(key)
              return value && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
                ? [[key, value]]
                : []
            })
          )
        }
      }
    }
  })
  readonly projectId = toSignal(this.route.paramMap.pipe(map((params) => params.get('id')!)), {
    initialValue: this.route.snapshot.paramMap.get('id')!
  })
  private destroyed = false
  readonly projects = inject(XpertProjectService)
  readonly conversations = inject(ChatConversationService)
  readonly dialog = inject(Dialog)
  private readonly injector = inject(Injector)
  readonly unregister = registerWorkbenchNavigationOpenCommand(inject(ViewClientCommandRegistry), {
    active: () => !this.readOnly() && this.active(),
    navigate: (commands, options) => this.router.navigate(commands, options),
    openAssistantProject: async (target, context) => {
      if (context?.assistantId && target.view) {
        return this.openProjectWorkbenchView(target.view, context.assistantId, target.projectId)
      }
      if (
        this.destroyed ||
        target.projectId !== this.projectId() ||
        !target.view ||
        !['platform.agent-results__results', 'platform.coding-execution__execution'].includes(target.view.viewKey) ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(target.view.selectionId ?? '')
      )
        throw Error('PROJECT_TASK_CONTEXT_REQUIRED')
      this.dialog.open(XpertProjectExecutionResultDialogComponent, {
        data: { projectId: target.projectId, viewKey: target.view.viewKey, selectionId: target.view.selectionId },
        width: 'min(96vw, 1200px)',
        maxWidth: 'calc(100vw - 24px)',
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog'
      })
    },
    openWorkbenchView: async (view, context) => {
      return this.openProjectWorkbenchView(view, context?.assistantId, context?.projectId)
    },
    openAssistantConversation: async (target) => {
      const projectId = this.projectId()
      const userId = this.runtimeUserId()
      if (target.projectId !== projectId) throw Error('PROJECT_TASK_CONTEXT_REQUIRED')
      const conversation = await firstValueFrom(
        this.conversations.getOneById(target.conversationId, { relations: ['xpert'] })
      )
      // A resolved conversation must still match the host identity and the exact requested execution context.
      if (
        this.destroyed ||
        !this.active() ||
        userId !== this.runtimeUserId() ||
        projectId !== this.projectId() ||
        conversation.projectId !== projectId ||
        conversation.id !== target.conversationId ||
        (target.threadId && target.threadId !== conversation.threadId)
      ) {
        throw Error('PROJECT_TASK_CONTEXT_CHANGED')
      }
      this.dialog.open(XpertProjectConversationDialogComponent, {
        data: {
          projectId,
          conversation,
          executionId: target.executionId
        },
        width: 'min(96vw, 1200px)',
        maxWidth: 'calc(100vw - 24px)',
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog'
      })
    }
  })
  private async openProjectWorkbenchView(
    view: WorkbenchExtensionViewOpenRequest,
    assistantId: string | undefined,
    targetProjectId: string | undefined
  ) {
    const projectId = this.projectId()
    // Project task entries must carry the server-resolved Assistant and stay
    // inside this host's Project. The Workbench entry service performs the
    // final Assistant/View authorization before routing to ChatKit.
    if (
      this.destroyed ||
      !this.active() ||
      targetProjectId !== projectId ||
      !assistantId ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(assistantId)
    )
      throw Error('PROJECT_TASK_CONTEXT_REQUIRED')
    const workbench = this.injector.get(WorkbenchEntryNavigation, null, { optional: true })
    if (!workbench) throw Error('PROJECT_TASK_CONTEXT_REQUIRED')
    const opened = await workbench.open(
      {
        target: 'workbench.view',
        assistantId,
        organizationId: this.store.organizationId ?? null,
        projectId,
        ...view
      },
      { layout: 'maximized' }
    )
    if (opened === false) throw Error('PROJECT_TASK_CONTEXT_CHANGED')
    return opened
  }
  ngOnDestroy() {
    this.destroyed = true
    this.unregister()
  }
}

import { ZardIconComponent } from '@xpert-ai/headless-ui'
import { Dialog } from '@angular/cdk/dialog'
import { CdkMenuModule, CdkMenuTrigger } from '@angular/cdk/menu'
import { CommonModule } from '@angular/common'
import { Component, computed, HostListener, inject, model, signal, ViewContainerRef } from '@angular/core'
import { toObservable } from '@angular/core/rxjs-interop'
import { FormsModule } from '@angular/forms'
import { ActivatedRoute, Router } from '@angular/router'
import { XpSpinComponent, nonBlank, ZardTooltipImports, OverlayAnimations } from '@xpert-ai/headless-ui'

import { TranslateModule, TranslateService } from '@ngx-translate/core'
import {
  ChatConversationService,
  ChecklistItem,
  getErrorMessage,
  IChatConversation,
  OrderTypeEnum,
  XpertAPIService
} from 'apps/cloud/src/app/@core'
import { XpertExportDslComponent, XpertPublishComponent } from 'apps/cloud/src/app/@shared/xpert'
import { formatRelative } from 'date-fns'
import {
  BehaviorSubject,
  catchError,
  combineLatestWith,
  distinctUntilChanged,
  filter,
  map,
  of,
  shareReplay,
  startWith,
  switchMap,
  tap
} from 'rxjs'
import { getDateLocale } from '../../../../@core'
import { SelectionService, XpertStudioApiService } from '../domain'
import { XpertExecutionService } from '../services/execution.service'
import { XpertStudioComponent } from '../studio.component'
import { XpertPublishVersionComponent } from './publish/publish.component'
import { ChecklistComponent } from '@cloud/app/@shared/common'

import { XpertSettingsService } from '@cloud/app/@core/services/xpert-settings.service'
import { createStudioSettingsSource } from './studio-settings-source'

@Component({
  selector: 'xpert-studio-header',
  standalone: true,
  imports: [
    ZardIconComponent,
    CommonModule,
    FormsModule,
    CdkMenuModule,
    ...ZardTooltipImports,
    TranslateModule,
    XpSpinComponent,
    ChecklistComponent
  ],
  templateUrl: './header.component.html',
  styleUrl: './header.component.scss',
  animations: [...OverlayAnimations]
})
export class XpertStudioHeaderComponent {
  readonly xpertStudioComponent = inject(XpertStudioComponent)
  readonly xpertAPI = inject(XpertAPIService)
  readonly apiService = inject(XpertStudioApiService)
  readonly selectionService = inject(SelectionService)
  readonly executionService = inject(XpertExecutionService)
  readonly chatConversationService = inject(ChatConversationService)
  readonly #dialog = inject(Dialog)
  readonly #translate = inject(TranslateService)
  readonly router = inject(Router)
  readonly route = inject(ActivatedRoute)
  readonly #viewContainerRef = inject(ViewContainerRef)

  // Inputs
  readonly sidePanel = model<'preview' | 'variables' | 'environments' | 'commands'>(null)
  private readonly settings = inject(XpertSettingsService)

  readonly team = computed(() => this.xpertStudioComponent.team())
  readonly xpert = this.xpertStudioComponent.xpert
  readonly version = computed(() => this.team()?.version)
  readonly latest = computed(() => this.team()?.latest)
  readonly versions = computed(() => {
    const versions = this.apiService.versions()?.filter(nonBlank)
    return versions.sort((a, b) => Number(b.version) - Number(a.version))
  })
  readonly draft = this.apiService.pristineDraft
  readonly unsaved = this.apiService.unsaved
  readonly draftSavedDate = computed(() => {
    if (this.draft()?.savedAt) {
      return new Date(this.draft().savedAt).toLocaleTimeString()
    }
    return null
  })
  readonly latestPublishDate = computed(() => {
    const publishDate = this.team()?.publishAt
    if (publishDate) {
      return formatRelative(new Date(publishDate), new Date(), {
        locale: getDateLocale(this.#translate.currentLang)
      })
    }
    return null
  })
  readonly checklist = computed(() => this.draft()?.checklist)
  readonly environment = this.apiService.environment

  // Executions
  readonly xpertId$ = toObservable(this.team).pipe(
    map((xpert) => xpert?.id),
    distinctUntilChanged(),
    filter(nonBlank)
  )
  readonly refreshConv$ = new BehaviorSubject<void>(null)
  readonly loadingConv = signal(false)
  readonly conversations$ = this.xpertId$.pipe(
    combineLatestWith(this.refreshConv$),
    tap(() => this.loadingConv.set(true)),
    switchMap(([id]) =>
      this.chatConversationService.findAllByXpert(id, {
        where: { from: { $in: ['debugger', 'knowledge'] } },
        order: { updatedAt: OrderTypeEnum.DESC }
      })
    ),
    map(({ items }) => items),
    tap(() => this.loadingConv.set(false)),
    shareReplay(1)
  )

  readonly conversationId = this.executionService.conversationId

  // Diagram of agents
  readonly refreshDiagram$ = new BehaviorSubject<void>(null)
  readonly diagram$ = this.refreshDiagram$.pipe(
    switchMap(() =>
      this.xpertAPI.getDiagram(this.xpert().id).pipe(
        map((imageBlob) => (imageBlob ? { image: URL.createObjectURL(imageBlob), error: null } : null)),
        catchError((err) => of({ image: null, error: getErrorMessage(err) })),
        startWith(null)
      )
    ),
    shareReplay(1)
  )

  saveDraft() {
    this.apiService.saveDraft().subscribe()
  }

  publish() {
    this.#dialog.open(XpertPublishVersionComponent, {
      backdropClass: 'backdrop-blur-xs-black',
      panelClass: 'xp-overlay-pane-dialog',
      maxWidth: 'calc(100vw - 32px)',
      viewContainerRef: this.#viewContainerRef
    })
  }

  resume() {
    this.apiService.resume()
  }

  selectVersion(id: string) {
    this.router.navigate(['../../', id, 'agents'], { relativeTo: this.route })
  }

  togglePreview() {
    this.sidePanel.update((state) => (state === 'preview' ? null : 'preview'))
  }

  toggleVariables() {
    this.sidePanel.update((state) => (state === 'variables' ? null : 'variables'))
  }
  toggleEnvs() {
    this.sidePanel.update((state) => (state === 'environments' ? null : 'environments'))
  }

  toggleCommands() {
    this.sidePanel.update((state) => (state === 'commands' ? null : 'commands'))
  }

  async openSettings() {
    if (!this.apiService.storage || this.apiService.settingsEditing()) return
    this.apiService.settingsEditing.set(true)
    try {
      await this.settings.open(
        this.#viewContainerRef,
        this.xpert().id,
        undefined,
        createStudioSettingsSource(this.apiService),
        undefined,
        'draft'
      )
    } finally {
      this.apiService.settingsEditing.set(false)
    }
  }

  openConversation(item: IChatConversation) {
    this.sidePanel.set('preview')
    this.executionService.setConversation(item)
  }

  export(isDraft = false) {
    this.#dialog
      .open(XpertExportDslComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 32px)',
        data: {
          xpertId: this.xpert().id,
          slug: this.xpert().slug,
          isDraft
        }
      })
      .closed.subscribe({
        next: () => {}
      })
  }

  publishToIntegration() {
    this.#dialog
      .open(XpertPublishComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 32px)',
        data: {
          xpert: this.xpert()
        }
      })
      .closed.subscribe({})
  }

  onCheckItem(item: ChecklistItem) {
    if (item.node) {
      this.xpertStudioComponent.centerGroupOrNode(item.node)
      this.selectionService.selectNode(item.node)
    }
  }

  @HostListener('window:keydown', ['$event'])
  handleCtrlS(event: KeyboardEvent) {
    if (!this.apiService.settingsEditing() && (event.metaKey || event.ctrlKey) && event.key === 's') {
      event.preventDefault() // Prevent the default save dialog
      this.saveDraft()
    }
  }

  onMenuOpened(trigger: CdkMenuTrigger) {
    const updatePosition = () => (trigger as any).overlayRef?.updatePosition()

    queueMicrotask(updatePosition)
    requestAnimationFrame(updatePosition)
    window.setTimeout(updatePosition, 220)
  }
}

import { createSecureUuid } from '@xpert-ai/plugin-sdk/browser'
import { remoteComponentError } from './remote-component-error'
import {
  REMOTE_COMPONENT_CHANNEL,
  REMOTE_COMPONENT_PROTOCOL_VERSION,
  isRemoteComponentMessage,
  type RemoteComponentMessage
} from './remote-component-message'
import { injectOrganization } from '@cloud/app/@core/state'
import { RemoteEditorClose } from './remote-editor-close'
import { matchesHost, matchesSubscription, createRemoteHostEvent } from './remote-host-event-filters'
import { createLocalDraftBridge } from '@xpert-ai/xpert-sdk/workbench/browser'
import { getAvailableFrameHeight, RemoteFramePaint, RETAINED_VIEW_TAB } from './remote-frame-layout'
import { remoteViewState } from './remote-view-state'
import { remoteFileDataUrl } from './remote-file-data-url'
import { createRemoteTheme, type RemoteComponentTheme, type RemoteComponentThemeMode } from './remote-component-theme'
import { CommonModule, DOCUMENT } from '@angular/common'
import {
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild
} from '@angular/core'
import { firstValueFrom, map, Subject, takeUntil, type Observable } from 'rxjs'
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import {
  WORKBENCH_CONTENT_DRAFT_COMMAND,
  XPERT_REMOTE_COMPONENT_INVOKE_CLIENT_COMMAND_MESSAGE_TYPE,
  XpertExtensionViewManifest,
  XpertViewActionDefinition,
  XpertViewFileAccessPurpose,
  XpertViewFileAccessSessionResult,
  XpertViewParameterDefinition,
  XpertViewQuery,
  XpertViewHostEventSubscription,
  XpertViewRuntimeScopeInput
} from '@xpert-ai/contracts'
import { SafePipe } from '@xpert-ai/headless-ui'
import { getErrorMessage, injectToastr, injectViewExtensionApi } from '@cloud/app/@core'
import { ErrorStateComponent } from '@cloud/app/@shared/common'
import { environment } from '@cloud/environments/environment'
import { XpThemeService } from '@xpert-ai/headless-ui'
import { ViewClientCommandRegistry } from '../view-client-command-registry.service'
import {
  resolveViewRuntimeDataScopeKey,
  ViewHostEventBus,
  type XpertViewHostEventMessage
} from '../view-host-event-bus.service'

@Component({
  standalone: true,
  selector: 'xp-remote-component-renderer',
  host: { class: 'block min-w-0 w-full', '[class.relative]': 'retained' },
  imports: [CommonModule, SafePipe, TranslateModule, ErrorStateComponent],
  template: `
    @if (error()) {
      <div
        data-remote-component-error
        [class]="fillAvailableHeight() ? 'h-full min-h-0 overflow-y-auto' : 'overflow-y-auto'"
      >
        <div
          [class]="
            fillAvailableHeight()
              ? 'flex min-h-full w-full items-center justify-center px-4 py-6 sm:px-6'
              : 'flex min-h-[32rem] w-full items-center justify-center px-4 py-6 sm:px-6'
          "
        >
          <xp-error-state
            class="w-full max-w-2xl mb-8"
            [error]="error()"
            [title]="'XP.ViewExtension.RemoteComponentLoadFailed' | translate: { Default: 'Unable to load this view' }"
            [description]="
              'XP.ViewExtension.RemoteComponentLoadFailedHint'
                | translate
                  : { Default: 'The remote component did not start. Try again or review the technical details.' }
            "
            [retryable]="true"
            (retry)="retryEntry()"
          />
        </div>
      </div>
    } @else {
      @if (starting()) {
        <div
          role="status"
          aria-busy="true"
          class="absolute inset-0 flex items-center justify-center bg-background text-sm text-muted-foreground"
        >
          {{ 'XP.KEY_WORDS.Loading' | translate: { Default: 'Loading...' } }}
        </div>
      }
      @if (entryUrl()) {
        @if (isolatedOrigin()) {
          <iframe
            #frame
            [style.color-scheme]="retained ? remoteThemeMode() : null"
            [class.invisible]="starting()"
            [attr.inert]="contextReady() ? null : ''"
            class="block w-full border-0"
            [class.h-full]="fillAvailableHeight()"
            [class.min-h-full]="!fillAvailableHeight()"
            [style.height.px]="fillAvailableHeight() ? null : height()"
            [attr.title]="manifest().title.en_US"
            [src]="entryUrl() | safe: 'resourceUrl'"
            allow="autoplay; fullscreen"
            sandbox="allow-downloads allow-forms allow-popups allow-popups-to-escape-sandbox allow-scripts"
            (load)="handleFrameLoad()"
          ></iframe>
        } @else {
          <iframe
            #frame
            [style.color-scheme]="retained ? remoteThemeMode() : null"
            [class.invisible]="starting()"
            [attr.inert]="contextReady() ? null : ''"
            class="block w-full border-0"
            [class.h-full]="fillAvailableHeight()"
            [class.min-h-full]="!fillAvailableHeight()"
            [style.height.px]="fillAvailableHeight() ? null : height()"
            [attr.title]="manifest().title.en_US"
            [src]="entryUrl() | safe: 'resourceUrl'"
            allow="autoplay; fullscreen"
            sandbox="allow-downloads allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-same-origin allow-scripts"
            (load)="handleFrameLoad()"
          ></iframe>
        }
      }
    }
  `
})
export class RemoteComponentRendererComponent {
  private readonly editorClose = new RemoteEditorClose((body) =>
    this.sendToFrame('editorEvent', { ...body, scopeRevision: this.#entryRequestId })
  )
  prepareEditorClose(resourceId: string) {
    return this.editorClose.prepare(resourceId)
  }
  readonly actionPending = output<boolean>()
  readonly isolatedOrigin = input(false)
  readonly hostType = input.required<string>()
  readonly hostId = input.required<string>()
  readonly manifest = input.required<XpertExtensionViewManifest>()
  readonly query = input<XpertViewQuery>({})
  readonly active = input<boolean>(true)
  readonly fillAvailableHeight = input(false)
  readonly runtimeScope = input<XpertViewRuntimeScopeInput | null>(null)
  readonly runtimeUserId = input<string | null>(null)

  readonly #organization = injectOrganization()
  readonly #api = injectViewExtensionApi()
  readonly #toastr = injectToastr()
  readonly #clientCommands = inject(ViewClientCommandRegistry)
  readonly #destroyRef = inject(DestroyRef)
  readonly #document = inject(DOCUMENT)
  readonly #themeService = inject(XpThemeService)
  readonly #translate = inject(TranslateService)
  readonly remoteLocale = toSignal(this.#translate.onLangChange.pipe(map((event) => event.lang)), {
    initialValue: this.#translate.currentLang || this.#document.documentElement.lang
  })
  readonly #hostEvents = inject(ViewHostEventBus)
  readonly frame = viewChild('frame', { read: ElementRef<HTMLIFrameElement> })

  readonly contextReady = signal(false)
  readonly #paint = new RemoteFramePaint()
  readonly retained = inject(RETAINED_VIEW_TAB, { optional: true })
  readonly starting = computed(() => this.retained && !this.#paint.painted())
  readonly #contextCancelled = new Subject<void>()
  readonly entryUrl = signal<string | null>(null)
  readonly error = signal<string | null>(null)
  readonly requestedHeight = signal(520)
  readonly viewportBound = signal(false)
  readonly viewportHeight = signal(720)
  readonly height = computed(() => {
    const requested = Math.max(this.requestedHeight(), 520)
    if (this.fillAvailableHeight()) {
      return this.viewportHeight()
    }
    return this.viewportBound() ? Math.min(requested, this.viewportHeight()) : requested
  })
  readonly #instanceNonce = signal(createSecureUuid())
  readonly instanceId = computed(() => `${this.manifest().key}:${this.#instanceNonce()}`)
  readonly remoteThemeMode = computed<RemoteComponentThemeMode>(() =>
    this.#themeService.themeClass() === 'dark' ? 'dark' : 'light'
  )

  // Each context owns its cached bindings; cancellation also guards asynchronous browser storage.
  #draftAbort = new AbortController()
  readonly #localDraft = computed(() => {
    const hostType = this.hostType(),
      hostId = this.hostId(),
      viewKey = this.manifest().key
    const scope = this.runtimeScope(),
      identity = this.instanceId(),
      userId = this.runtimeUserId(),
      organizationId = this.#organization()?.id
    return createLocalDraftBridge(
      async (resourceId) => {
        const binding = await this.untilDestroyed(
          this.#api.getLocalDraftBinding(hostType, hostId, viewKey, resourceId, scope ?? undefined)
        )
        if (
          identity !== this.instanceId() ||
          userId !== this.runtimeUserId() ||
          organizationId !== this.#organization()?.id ||
          scope !== this.runtimeScope() ||
          !this.contextReady()
        )
          throw new Error('Stale editor context.')
        return binding
      },
      {
        // Cloud owns browser budgets and offline editing policy; frames cannot override them.
        storage: { maxDraftBytes: 20 * 1024 * 1024, maxTotalBytes: 50 * 1024 * 1024, maxDrafts: 20 },
        allowCachedWrites: true,
        maxCachedBindings: 16
      }
    )
  })

  #entryRequestId = 0
  #loadedEntryIdentity: string | null = null
  #initializedInstanceId: string | null = null
  #initializedRevision = -1
  #entryObjectUrl: string | null = null
  // Keep the fetched HTML so the renderer can reuse the exact same payload if a blob iframe stays blank.
  #documentIdentity: string | null = null
  #entryHtml: string | null = null
  // Debounces the blank-frame check across both entry assignment and iframe load events.
  #srcdocFallbackTimer: number | null = null
  #viewportUpdateFrame: number | null = null
  readonly #hostEventDebounces = new Map<string, number>()
  #fileAccessSession: XpertViewFileAccessSessionResult | null = null
  #fileAccessSessionPromise: Promise<XpertViewFileAccessSessionResult> | null = null
  #fileAccessEpoch = 0
  readonly #fileObjectUrls = new Set<string>()

  constructor() {
    const onMessage = (event: MessageEvent) => this.handleMessage(event)
    const onViewportChange = () => this.scheduleViewportHeightUpdate()
    const hostEventSubscription = this.#hostEvents.events$.subscribe((event) => this.handleHostEvent(event))
    window.addEventListener('message', onMessage)
    window.addEventListener('resize', onViewportChange)
    window.addEventListener('scroll', onViewportChange, true)
    this.#destroyRef.onDestroy(() => {
      this.editorClose.cancel()
      ++this.#entryRequestId
      this.#draftAbort.abort()
      this.#contextCancelled.next()
      this.#contextCancelled.complete()
      hostEventSubscription.unsubscribe()
      window.removeEventListener('message', onMessage)
      window.removeEventListener('resize', onViewportChange)
      window.removeEventListener('scroll', onViewportChange, true)
      this.#hostEventDebounces.clear()
      this.resetFileAccessSession()
      this.cancelViewportHeightUpdate()
      this.clearEntryUrl()
    })

    effect(() => {
      const active = this.active()
      const manifest = this.manifest()
      const hostType = this.hostType()
      const hostId = this.hostId()
      const runtimeScope = this.runtimeScope()
      if ((!active && !this.entryUrl()) || manifest.view.type !== 'remote_component') {
        return
      }

      const entryIdentity = JSON.stringify([
        hostType,
        hostId,
        manifest.key,
        this.runtimeUserId(),
        this.#organization()?.id,
        runtimeScope
      ])
      if (entryIdentity === this.#loadedEntryIdentity) {
        return
      }
      const documentIdentity = JSON.stringify([
        hostType,
        hostId,
        manifest.key,
        this.runtimeUserId(),
        this.#organization()?.id,
        manifest.source,
        manifest.view
      ])
      const preserveDocument = documentIdentity === this.#documentIdentity
      this.#documentIdentity = documentIdentity
      this.#loadedEntryIdentity = entryIdentity
      void untracked(() =>
        this.loadEntry(++this.#entryRequestId, hostType, hostId, manifest.key, runtimeScope, preserveDocument)
      )
    })

    effect(() => {
      const entryUrl = this.entryUrl()
      this.remoteThemeMode()
      this.remoteLocale()
      this.query()
      if (!entryUrl || !this.frame()?.nativeElement.contentWindow) {
        return
      }

      if (this.#initializedInstanceId === this.instanceId()) {
        this.sendInitToFrame()
      }
    })

    effect(() => {
      const active = this.active()
      if (!this.entryUrl() || this.#initializedInstanceId !== this.instanceId()) {
        return
      }
      this.sendToFrame('viewActive', { active })
      if (this.retained) this.sendToFrame('visibility', { visible: active })
    })
  }

  retryEntry() {
    const manifest = this.manifest()
    if (!this.active() || manifest.view.type !== 'remote_component') {
      return
    }

    void this.loadEntry(++this.#entryRequestId, this.hostType(), this.hostId(), manifest.key, this.runtimeScope())
  }

  private async loadEntry(
    requestId: number,
    hostType: string,
    hostId: string,
    viewKey: string,
    runtimeScope: XpertViewRuntimeScopeInput | null,
    preserveDocument = false
  ) {
    this.editorClose.cancel()
    this.contextReady.set(false)
    this.#draftAbort.abort()
    this.#draftAbort = new AbortController()
    this.#contextCancelled.next()
    this.error.set(null)
    if (!preserveDocument) this.clearEntryUrl()
    if (!preserveDocument) {
      this.requestedHeight.set(520)
      this.viewportBound.set(false)
      this.updateViewportHeight()
    }
    if (!preserveDocument) this.#instanceNonce.set(createSecureUuid())
    this.resetFileAccessSession()

    try {
      const html = await this.untilDestroyed(
        this.#api.getRemoteComponentEntry(hostType, hostId, viewKey, runtimeScope ?? undefined)
      )
      if (requestId !== this.#entryRequestId) {
        return
      }
      this.contextReady.set(true)
      // Context events do not depend on visibility or manifest subscriptions.
      if (preserveDocument && html === this.#entryHtml && this.entryUrl()) {
        if (this.#initializedInstanceId === this.instanceId()) {
          this.sendToFrame('hostEvent', {
            event: {
              id: createSecureUuid(),
              type: 'view.context.changed',
              source: 'xpert',
              receivedAt: new Date().toISOString(),
              data: {
                revision: requestId,
                runtimeScope: {
                  projectId: runtimeScope?.projectId ?? null,
                  conversationId: runtimeScope?.conversationId ?? null
                }
              }
            }
          })
        } else this.sendInitToFrame()
        return
      }
      if (preserveDocument) this.#instanceNonce.set(createSecureUuid())
      this.setEntryHtml(html)
    } catch (error) {
      if (requestId !== this.#entryRequestId) {
        return
      }
      this.clearEntryUrl()
      this.error.set(getErrorMessage(error))
    }
  }

  private setEntryHtml(html: string) {
    this.clearEntryUrl()
    this.#entryHtml = html
    // Blob URLs remain the primary load path; srcdoc is only used later if this iframe renders blank.
    const objectUrl = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }))
    this.#entryObjectUrl = objectUrl
    this.entryUrl.set(objectUrl)
    if (this.retained)
      this.#paint.waitForInit(() => {
        this.clearEntryUrl()
        this.error.set('Timed out waiting for the view to send ready.')
      })
    this.scheduleSrcdocFallbackCheck()
  }

  private clearEntryUrl() {
    this.#paint.reset()
    this.cancelSrcdocFallbackCheck()
    const objectUrl = this.#entryObjectUrl
    this.#entryObjectUrl = null
    this.#entryHtml = null
    this.#initializedInstanceId = null
    this.entryUrl.set(null)
    // Remove a previous fallback document before the next remote component entry is mounted.
    this.frame()?.nativeElement.removeAttribute('srcdoc')
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl)
    }
  }

  private handleMessage(event: MessageEvent) {
    const message = event.data as RemoteComponentMessage
    if (!isRemoteComponentMessage(message)) {
      return
    }
    if (event.source !== this.frame()?.nativeElement.contentWindow) {
      return
    }

    if (message.type === 'ready') {
      this.cancelSrcdocFallbackCheck()
      if (this.#initializedInstanceId === this.instanceId() && this.#initializedRevision === this.#entryRequestId) {
        return
      }
      this.#initializedInstanceId = this.instanceId()
      this.sendInitToFrame()
      return
    }

    if (message.instanceId !== this.instanceId()) {
      return
    }

    if (
      !this.contextReady() ||
      (typeof message.scopeRevision === 'number' && message.scopeRevision !== this.#entryRequestId)
    ) {
      if (message.requestId)
        this.sendToFrame('error', {
          requestId: message.requestId,
          code: 'context_changed',
          message: 'View context changed'
        })
      return
    }
    switch (message.type) {
      case 'closePrepared':
        if (message.scopeRevision === this.#entryRequestId)
          this.editorClose.acknowledge(message.requestId, message.ready)
        return
      case 'saveViewState':
        this.viewState(message.state)
        return
      case 'resize':
        this.requestedHeight.set(Math.max(Number(message.height) || 0, 520))
        this.viewportBound.set(message.viewportBound === true)
        this.updateViewportHeight()
        this.scheduleViewportHeightUpdate()
        return
      case 'notify':
        this.notify(message)
        return
      case 'requestData':
        void this.handleRequest(message, 'data', () =>
          this.untilDestroyed(
            this.#api.getViewData(
              this.hostType(),
              this.hostId(),
              this.manifest().key,
              toQuery(message.query),
              this.runtimeScope() ?? undefined
            )
          )
        )
        return
      case 'requestParameterOptions':
        void this.handleRequest(message, 'parameterOptions', () => this.handleParameterOptionsRequest(message))
        return
      case 'executeAction':
        void this.handleRequest(message, 'actionResult', () => this.handleActionRequest(message))
        return
      case 'executeFileAction':
        void this.handleRequest(message, 'fileActionResult', () => this.handleFileActionRequest(message))
        return
      case 'requestFileAccess':
        void this.handleRequest(message, 'fileAccessResult', () => this.handleFileAccessRequest(message))
        return
      case XPERT_REMOTE_COMPONENT_INVOKE_CLIENT_COMMAND_MESSAGE_TYPE:
        void this.handleRequest(message, 'clientCommandResult', () => this.handleClientCommandRequest(message))
        return
      default:
        return
    }
  }

  private untilDestroyed<T>(source: Observable<T>): Promise<T> {
    return firstValueFrom(source.pipe(takeUntil(this.#contextCancelled), takeUntilDestroyed(this.#destroyRef)))
  }

  private async handleRequest(message: RemoteComponentMessage, responseType: string, run: () => Promise<unknown>) {
    const instanceId = this.instanceId()
    const revision = this.#entryRequestId
    const requestId = typeof message.requestId === 'string' ? message.requestId : undefined
    const action = responseType === 'actionResult' || responseType === 'fileActionResult'
    if (action) this.actionPending.emit(true)
    try {
      const result = await run()
      if (this.#destroyRef.destroyed || instanceId !== this.instanceId() || revision !== this.#entryRequestId) return
      this.sendToFrame(responseType, {
        requestId,
        scopeRevision: revision,
        [responseType === 'data' ? 'data' : 'result']: result
      })
    } catch (error) {
      if (this.#destroyRef.destroyed || instanceId !== this.instanceId() || revision !== this.#entryRequestId) return
      this.sendToFrame('error', { requestId, ...remoteComponentError(error) })
    } finally {
      if (action && !this.#destroyRef.destroyed) this.actionPending.emit(false)
    }
  }

  private async handleParameterOptionsRequest(message: RemoteComponentMessage) {
    const parameterKey = getString(message.parameterKey)
    if (!parameterKey || !this.findParameter(parameterKey)?.optionSource) {
      throw new Error(`Parameter '${parameterKey || ''}' is not available`)
    }
    return this.untilDestroyed(
      this.#api.getViewParameterOptions(
        this.hostType(),
        this.hostId(),
        this.manifest().key,
        parameterKey,
        toParameterOptionsQuery(message.query),
        this.runtimeScope() ?? undefined
      )
    )
  }

  private async handleActionRequest(message: RemoteComponentMessage) {
    const actionKey = getString(message.actionKey)
    const action = this.findAction(actionKey)
    if (!action || (action.transport ?? 'json') !== 'json') {
      throw new Error(`Action '${actionKey || ''}' is not available`)
    }
    const result = await this.untilDestroyed(
      this.#api.executeAction(
        this.hostType(),
        this.hostId(),
        this.manifest().key,
        action.key,
        {
          targetId: getString(message.targetId),
          input: toRecordOrNull(message.input),
          parameters: toRecord(message.parameters)
        },
        this.runtimeScope() ?? undefined
      )
    )
    if (!this.#destroyRef.destroyed && result.success) this.publishDataChanged(action)
    return result
  }

  private async handleFileActionRequest(message: RemoteComponentMessage) {
    const actionKey = getString(message.actionKey)
    const action = this.findAction(actionKey)
    const file = toRemoteFile(message.file)
    if (!action || (action.transport ?? 'json') !== 'file') {
      throw new Error(`File action '${actionKey || ''}' is not available`)
    }
    if (!file) {
      throw new Error('file is required')
    }
    const result = await this.untilDestroyed(
      this.#api.executeFileAction(
        this.hostType(),
        this.hostId(),
        this.manifest().key,
        action.key,
        {
          targetId: getString(message.targetId),
          input: toRecordOrNull(message.input),
          parameters: toRecord(message.parameters),
          file
        },
        this.runtimeScope() ?? undefined
      )
    )
    if (!this.#destroyRef.destroyed && result.success) this.publishDataChanged(action)
    return result
  }

  private publishDataChanged(action: XpertViewActionDefinition) {
    if (action.requiredHostAccess !== 'edit' && action.requiredHostAccess !== 'manage') {
      return
    }
    const runtimeScope = this.runtimeScope()
    const dataScopeKey = resolveViewRuntimeDataScopeKey(
      runtimeScope,
      this.runtimeUserId(),
      this.hostType(),
      this.hostId()
    )
    if (runtimeScope && !dataScopeKey) {
      return
    }
    this.#hostEvents.publish({
      id: createSecureUuid(),
      type: 'view.data.changed',
      source: 'view-extension',
      receivedAt: new Date().toISOString(),
      hostType: this.hostType(),
      hostId: this.hostId(),
      ...(dataScopeKey ? { dataScopeKey } : {}),
      data: { actionKey: action.key, originInstanceId: this.instanceId() },
      visualization: { viewKey: this.manifest().key }
    })
  }

  private async handleFileAccessRequest(message: RemoteComponentMessage) {
    const fileKey = getString(message.fileKey)
    const purpose = toFileAccessPurpose(message.purpose)
    if (!fileKey) {
      throw new Error('fileKey is required')
    }
    if (!purpose || !this.manifest().fileAccess?.purposes.includes(purpose)) {
      throw new Error(`File access purpose '${getString(message.purpose) || ''}' is not available`)
    }

    const revision = this.#entryRequestId
    const session = await this.ensureFileAccessSession()
    if (revision !== this.#entryRequestId) throw new Error('View context changed')
    const grant = await this.untilDestroyed(
      this.#api.createViewFileAccessGrant(session.sessionId, {
        fileKey,
        targetId: getString(message.targetId) ?? undefined,
        purpose
      })
    )
    if (revision !== this.#entryRequestId) throw new Error('View context changed')
    const blob = await this.untilDestroyed(
      this.#api.readViewFileAccessContent(session.sessionId, grant, this.runtimeScope() ?? undefined)
    )
    if (revision !== this.#entryRequestId || this.#destroyRef.destroyed) throw new Error('View context changed')
    if (purpose === 'download') {
      const url = await remoteFileDataUrl(blob, grant.mimeType)
      if (revision !== this.#entryRequestId || this.#destroyRef.destroyed) throw new Error('View context changed')
      return { ...grant, url }
    }
    const url = URL.createObjectURL(new Blob([blob], { type: grant.mimeType }))
    this.#fileObjectUrls.add(url)
    return { ...grant, url }
  }

  private async ensureFileAccessSession(): Promise<XpertViewFileAccessSessionResult> {
    const current = this.#fileAccessSession
    if (current && new Date(current.expiresAt).getTime() > Date.now() + 60_000) {
      return current
    }
    if (this.#fileAccessSessionPromise) {
      return this.#fileAccessSessionPromise
    }

    const epoch = this.#fileAccessEpoch
    const promise = this.untilDestroyed(
      this.#api.createViewFileAccessSession(
        this.hostType(),
        this.hostId(),
        this.manifest().key,
        this.runtimeScope() ?? undefined
      )
    ).then(async (session) => {
      if (epoch !== this.#fileAccessEpoch) {
        await firstValueFrom(this.#api.revokeViewFileAccessSession(session.sessionId)).catch(() => undefined)
        throw new Error('Remote view file access session is no longer active')
      }
      this.#fileAccessSession = session
      return session
    })
    this.#fileAccessSessionPromise = promise
    try {
      return await promise
    } finally {
      if (this.#fileAccessSessionPromise === promise) {
        this.#fileAccessSessionPromise = null
      }
    }
  }

  private resetFileAccessSession() {
    this.#fileAccessEpoch += 1
    this.#fileObjectUrls.forEach((url) => URL.revokeObjectURL(url))
    this.#fileObjectUrls.clear()
    const session = this.#fileAccessSession
    this.#fileAccessSession = null
    this.#fileAccessSessionPromise = null
    if (session) {
      void firstValueFrom(this.#api.revokeViewFileAccessSession(session.sessionId)).catch(() => undefined)
    }
  }

  private async handleClientCommandRequest(message: RemoteComponentMessage) {
    const commandKey = getString(message.commandKey)
    if (!commandKey || !this.manifest().clientCommands?.some((command) => command.key === commandKey)) {
      throw new Error(`Client command '${commandKey || ''}' is not available`)
    }

    if (commandKey === WORKBENCH_CONTENT_DRAFT_COMMAND)
      return this.#localDraft()(message.payload, this.#draftAbort.signal)
    if (this.retained && !this.active()) return { success: false, code: 'inactive' }
    return this.#clientCommands.execute(commandKey, message.payload, {
      instanceId: this.instanceId(),
      hostType: this.hostType(),
      hostId: this.hostId(),
      viewKey: this.manifest().key,
      manifest: this.manifest(),
      runtimeScope: this.runtimeScope() ?? undefined
    })
  }

  private findAction(actionKey?: string | null): XpertViewActionDefinition | null {
    return this.manifest().actions?.find((action) => action.key === actionKey) ?? null
  }

  private findParameter(parameterKey?: string | null): XpertViewParameterDefinition | null {
    return this.manifest().parameters?.find((parameter) => parameter.key === parameterKey) ?? null
  }

  private notify(message: RemoteComponentMessage) {
    const text = getString(message.message)
    if (!text) {
      return
    }
    if (message.level === 'error') {
      this.#toastr.error(text)
      return
    }
    this.#toastr.success(text)
  }

  private handleHostEvent(event: XpertViewHostEventMessage) {
    if (event.data?.['originInstanceId'] === this.instanceId()) {
      return
    }
    const runtimeScope = this.runtimeScope()
    if (
      !this.active() ||
      !matchesHost(
        event,
        this.hostType(),
        this.hostId(),
        resolveViewRuntimeDataScopeKey(runtimeScope, this.runtimeUserId(), this.hostType(), this.hostId()),
        runtimeScope !== null
      )
    ) {
      return
    }

    // Host events are page-wide; the manifest subscription is the only routing contract for remote views.
    const subscriptions = this.manifest().hostEvents?.subscriptions ?? []
    for (const subscription of subscriptions) {
      if (!matchesSubscription(event, subscription)) {
        continue
      }

      const actionType = subscription.action?.type ?? 'refresh'
      if (actionType !== 'forward' && actionType !== 'refresh-and-forward') {
        continue
      }

      const debounceMs = Math.max(0, subscription.action?.debounceMs ?? 0)
      // Match the existing workbench behavior: forward the first event immediately, then suppress duplicates.
      const debounceKey = [
        subscription.key,
        event.type,
        event.toolName ?? event.toolCallId ?? event.runId ?? event.id ?? ''
      ].join(':')
      const previousAt = this.#hostEventDebounces.get(debounceKey)
      const now = Date.now()
      if (debounceMs > 0 && previousAt !== undefined && now - previousAt < debounceMs) {
        continue
      }
      this.#hostEventDebounces.set(debounceKey, now)
      this.forwardHostEvent(subscription, event)
    }
  }

  private forwardHostEvent(subscription: XpertViewHostEventSubscription, event: XpertViewHostEventMessage) {
    console.info('[view-extension] forwarding host event to remote component', {
      event: event.type,
      source: event.source,
      toolName: event.toolName,
      hostType: event.hostType,
      hostId: event.hostId,
      viewKey: this.manifest().key,
      subscriptionKey: subscription.key
    })
    this.sendToFrame('hostEvent', {
      event: createRemoteHostEvent(event)
    })
  }

  private sendToFrame(type: string, body: Record<string, unknown> = {}) {
    this.frame()?.nativeElement.contentWindow?.postMessage(
      {
        channel: REMOTE_COMPONENT_CHANNEL,
        protocolVersion: REMOTE_COMPONENT_PROTOCOL_VERSION,
        instanceId: this.instanceId(),
        type,
        ...body
      },
      '*'
    )
  }

  private updateViewportHeight() {
    this.viewportHeight.set(getAvailableFrameHeight(this.frame()?.nativeElement, this.fillAvailableHeight()))
  }

  handleFrameLoad() {
    this.updateViewportHeight()
    this.scheduleViewportHeightUpdate()
    this.scheduleSrcdocFallbackCheck()
  }

  private scheduleSrcdocFallbackCheck() {
    if (typeof window === 'undefined' || this.#initializedInstanceId === this.instanceId()) {
      return
    }
    this.cancelSrcdocFallbackCheck()
    // Give the blob document a short chance to render before treating the iframe as blank.
    this.#srcdocFallbackTimer = window.setTimeout(() => {
      this.#srcdocFallbackTimer = null
      this.applySrcdocFallbackIfBlank()
    }, 250)
  }

  private cancelSrcdocFallbackCheck() {
    if (this.#srcdocFallbackTimer === null || typeof window === 'undefined') {
      return
    }
    window.clearTimeout(this.#srcdocFallbackTimer)
    this.#srcdocFallbackTimer = null
  }

  private applySrcdocFallbackIfBlank() {
    const html = this.#entryHtml
    const frame = this.frame()?.nativeElement
    if (!html || !frame || frame.getAttribute('srcdoc')) {
      return
    }

    try {
      const doc = frame.contentDocument
      // Either the remote root or any body content means the blob load succeeded.
      const hasRemoteDocument = Boolean(doc?.getElementById('root')) || Boolean(doc?.body?.childElementCount)
      if (hasRemoteDocument) {
        return
      }
    } catch {
      // If the blob document cannot be inspected, leave the original iframe source untouched.
      return
    }

    // Some Chromium/WebView sessions can leave a blob-backed iframe at an empty about:blank
    // document. srcdoc preserves the same iframe sandbox and postMessage bridge while ensuring
    // the already-fetched remote component HTML is actually loaded.
    frame.setAttribute('srcdoc', html)
  }

  private scheduleViewportHeightUpdate() {
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      this.updateViewportHeight()
      return
    }

    this.cancelViewportHeightUpdate()
    this.#viewportUpdateFrame = window.requestAnimationFrame(() => {
      this.#viewportUpdateFrame = null
      this.updateViewportHeight()

      if (this.fillAvailableHeight()) {
        this.#viewportUpdateFrame = window.requestAnimationFrame(() => {
          this.#viewportUpdateFrame = null
          this.updateViewportHeight()
        })
      }
    })
  }

  private cancelViewportHeightUpdate() {
    if (this.#viewportUpdateFrame === null || typeof window === 'undefined') {
      return
    }

    window.cancelAnimationFrame(this.#viewportUpdateFrame)
    this.#viewportUpdateFrame = null
  }

  private viewState(state?: unknown) {
    // Never share persisted UI preferences under an anonymous identity while the host resolves its user.
    if (!this.runtimeUserId()) return null
    return remoteViewState(
      [this.hostType(), this.hostId(), this.manifest().key, this.runtimeUserId(), this.runtimeScope()],
      state
    )
  }

  private sendInitToFrame() {
    if (!this.contextReady()) return
    this.#initializedRevision = this.#entryRequestId
    // Retained tabs deliver activation through visibility without reinitializing the document.
    const active = this.retained ? untracked(this.active) : this.active()
    this.sendToFrame('init', {
      manifest: this.manifest(),
      payload: {},
      initialQuery: this.query(),
      viewState: this.viewState(),
      runtimeScope: {
        projectId: this.runtimeScope()?.projectId ?? null,
        conversationId: this.runtimeScope()?.conversationId ?? null
      },
      scopeRevision: this.#entryRequestId,
      locale: this.remoteLocale(),
      theme: this.getRemoteTheme(),
      debug: { enabled: !environment.production, production: environment.production },
      active,
      ...(this.retained ? { visible: active } : {})
    })
    if (this.retained) this.#paint.afterInit()
  }

  private getRemoteTheme(): RemoteComponentTheme {
    return createRemoteTheme(this.#document, this.remoteThemeMode())
  }
}

function toQuery(value: unknown): XpertViewQuery {
  return isRecord(value) ? (value as XpertViewQuery) : {}
}

function toParameterOptionsQuery(value: unknown) {
  return isRecord(value) ? (value as { search?: string; parameters?: Record<string, unknown> }) : {}
}

function toRecord(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined
}

function toRecordOrNull(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null
}

function toRemoteFile(value: unknown): { name?: string; type?: string; size?: number; buffer: ArrayBuffer } | null {
  if (!isRecord(value) || !(value.buffer instanceof ArrayBuffer)) {
    return null
  }
  return {
    name: getString(value.name) ?? undefined,
    type: getString(value.type) ?? undefined,
    size: typeof value.size === 'number' ? value.size : undefined,
    buffer: value.buffer
  }
}

function getString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function toFileAccessPurpose(value: unknown): XpertViewFileAccessPurpose | null {
  return value === 'preview' || value === 'download' ? value : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

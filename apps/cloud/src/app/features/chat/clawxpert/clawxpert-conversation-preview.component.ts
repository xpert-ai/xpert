import { CommonModule, DOCUMENT } from '@angular/common'
import {
  Component,
  ElementRef,
  OnDestroy,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild
} from '@angular/core'
import { FormsModule } from '@angular/forms'
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser'
import { environment } from '@cloud/environments/environment'
import { TranslateModule } from '@ngx-translate/core'
import { ZardIconComponent, ZardButtonComponent, ZardInputDirective, ZardMenuImports } from '@xpert-ai/headless-ui'
import { TChatElementReference } from '@xpert-ai/contracts'
import { firstValueFrom } from 'rxjs'
import { injectToastr, resolveAbsoluteApiBaseUrl, SandboxService } from '../../../@core'
import {
  createClawXpertManagedServicesBrowserController,
  type ClawXpertManagedServicesBrowserControllerOptions,
  type ClawXpertManagedServicesSandboxApi
} from './clawxpert-managed-services-browser'

export type { ClawXpertBrowserStateChange } from './clawxpert-conversation-preview.utils'
import {
  PreviewOverlay,
  PreviewOverlayTarget,
  ClawXpertBrowserStateChange,
  DEFAULT_ZOOM_LEVEL,
  ZOOM_STEP,
  DEFAULT_DEVICE_VIEWPORT_WIDTH,
  DEFAULT_DEVICE_VIEWPORT_HEIGHT,
  RESPONSIVE_DEVICE_PRESET_ID,
  DeviceViewportResizeHandle,
  DeviceViewportPointer,
  DEVICE_VIEWPORT_PRESETS,
  BrowserNavigationOptions,
  ElementReferenceContext,
  sameOriginApiProxyUrl,
  clampZoomLevel,
  clampDeviceViewportSize,
  normalizeAddressUrl,
  formatBrowserDisplayUrl,
  appendBrowserCacheKey,
  isNonEmptyString,
  readTargetElement,
  ignoreBlockedFrameAccess,
  safelyAddFrameWindowEventListener,
  safelyRemoveFrameWindowEventListener,
  safelyRequestFrameAnimationFrame,
  safelyCancelFrameAnimationFrame,
  buildElementReference
} from './clawxpert-conversation-preview.utils'

@Component({
  standalone: true,
  selector: 'xp-clawxpert-conversation-preview',
  imports: [
    ZardIconComponent,
    CommonModule,
    FormsModule,
    TranslateModule,
    ZardButtonComponent,
    ZardInputDirective,
    ...ZardMenuImports
  ],
  templateUrl: './clawxpert-conversation-preview.component.html'
})
export class ClawXpertConversationPreviewComponent implements OnDestroy {
  readonly #sanitizer = inject(DomSanitizer)
  readonly #apiBaseUrl = resolveAbsoluteApiBaseUrl(environment.API_BASE_URL)
  readonly #sandboxService = inject(SandboxService)
  readonly #toastr = injectToastr()
  readonly #document = inject(DOCUMENT)
  #managedPreviewRequestId = 0
  #lastAppliedReloadKey: number | undefined
  #frameCleanup: (() => void) | null = null
  #frameSyncRequestId: number | null = null
  #frameSyncWindow: Window | null = null
  #hoveredTarget: PreviewOverlayTarget | null = null
  #selectedTarget: PreviewOverlayTarget | null = null
  #deviceViewportResizeCleanup: (() => void) | null = null

  readonly conversationId = input<string | null>(null)
  readonly serviceId = input<string | null | undefined>(null)
  readonly url = input<string | null | undefined>(null)
  readonly zoom = input<number | null | undefined>(DEFAULT_ZOOM_LEVEL)
  readonly deviceToolbarVisible = input<boolean | null | undefined>(false)
  readonly reloadKey = input<number | null | undefined>(0)
  readonly referenceRequest = output<TChatElementReference>()
  readonly browserStateChange = output<ClawXpertBrowserStateChange>()
  readonly frameRef = viewChild<ElementRef<HTMLIFrameElement>>('previewFrame')

  readonly addressValue = signal('')
  readonly activeServiceId = signal<string | null>(null)
  readonly displayUrl = signal<string | null>(null)
  readonly externalUrl = signal<string | null>(null)
  readonly managedPreviewUrl = signal<string | null>(null)
  readonly zoomLevel = signal(DEFAULT_ZOOM_LEVEL)
  readonly deviceToolbar = signal(false)
  readonly deviceViewportWidth = signal(DEFAULT_DEVICE_VIEWPORT_WIDTH)
  readonly deviceViewportHeight = signal(DEFAULT_DEVICE_VIEWPORT_HEIGHT)
  readonly selectedDevicePresetId = signal(RESPONSIVE_DEVICE_PRESET_ID)
  readonly deviceViewportWidthText = computed(() => String(this.deviceViewportWidth()))
  readonly deviceViewportHeightText = computed(() => String(this.deviceViewportHeight()))
  readonly deviceViewportPresets = DEVICE_VIEWPORT_PRESETS
  readonly reloadNonce = signal(0)
  readonly cacheBustNonce = signal(0)
  readonly history = signal<string[]>([])
  readonly historyIndex = signal(-1)
  readonly mode = signal<'browse' | 'inspect'>('browse')
  readonly hoveredOverlay = signal<PreviewOverlay | null>(null)
  readonly selectedOverlay = signal<PreviewOverlay | null>(null)

  readonly selectedDevicePreset = computed(() => {
    const selectedDevicePresetId = this.selectedDevicePresetId()
    return (
      this.deviceViewportPresets.find((preset) => preset.id === selectedDevicePresetId) ?? this.deviceViewportPresets[0]
    )
  })
  readonly selectedDevicePresetLabelKey = computed(
    () => this.selectedDevicePreset()?.labelKey ?? 'XP.Chat.ClawXpert.Responsive'
  )
  readonly selectedDevicePresetDefaultLabel = computed(() => this.selectedDevicePreset()?.defaultLabel ?? 'Responsive')
  readonly activeOverlay = computed(() => this.selectedOverlay() ?? this.hoveredOverlay())
  readonly hasManagedPreview = computed(
    () => isNonEmptyString(this.conversationId()) && isNonEmptyString(this.activeServiceId())
  )
  readonly hasBrowserTarget = computed(() =>
    this.hasManagedPreview() ? !!this.managedPreviewUrl() : !!this.externalUrl()
  )
  readonly canGoBack = computed(() => this.historyIndex() > 0)
  readonly canGoForward = computed(() => this.historyIndex() >= 0 && this.historyIndex() < this.history().length - 1)
  readonly framePercentSize = computed(() => 100 / (this.zoomLevel() / 100))
  readonly frameTransform = computed(() => `scale(${this.zoomLevel() / 100})`)
  readonly externalResourceUrl = computed<SafeResourceUrl | null>(() => {
    const externalUrl = this.externalUrl()
    const managedPreviewUrl = this.hasManagedPreview() ? this.managedPreviewUrl() : null
    const browserUrl = managedPreviewUrl ?? (externalUrl ? sameOriginApiProxyUrl(externalUrl, this.#apiBaseUrl) : null)
    const previewUrl = managedPreviewUrl
      ? managedPreviewUrl
      : browserUrl
        ? appendBrowserCacheKey(browserUrl, this.reloadNonce(), this.cacheBustNonce())
        : null
    return previewUrl ? this.#sanitizer.bypassSecurityTrustResourceUrl(previewUrl) : null
  })
  readonly browserResourceUrl = computed(() => this.externalResourceUrl())
  readonly openableUrl = computed(() => (this.hasManagedPreview() ? this.managedPreviewUrl() : this.externalUrl()))

  constructor() {
    effect(() => {
      const conversationId = this.conversationId()
      const serviceId = this.serviceId()
      const url = this.url()
      const normalizedServiceId = isNonEmptyString(serviceId) ? serviceId : null

      untracked(() => {
        this.#managedPreviewRequestId += 1
        this.resetFrameState()
        this.activeServiceId.set(normalizedServiceId)
        this.externalUrl.set(null)
        this.managedPreviewUrl.set(null)
        this.displayUrl.set(null)
        this.addressValue.set('')
        this.history.set([])
        this.historyIndex.set(-1)

        if (isNonEmptyString(url)) {
          void this.navigateToAddress(url, {
            emitState: false,
            preserveManagedService: true,
            pushHistory: false
          })
        }

        if (isNonEmptyString(conversationId) && normalizedServiceId) {
          void this.loadManagedPreviewSession(conversationId, normalizedServiceId)
        }
      })
    })

    effect(() => {
      this.zoomLevel.set(clampZoomLevel(this.zoom()))
    })

    effect(() => {
      this.deviceToolbar.set(this.deviceToolbarVisible() === true)
    })

    effect(() => {
      const reloadKey = this.reloadKey()
      const nextReloadKey = typeof reloadKey === 'number' && Number.isFinite(reloadKey) ? reloadKey : 0
      untracked(() => {
        const reloadAlreadyApplied = this.reloadNonce() === nextReloadKey
        const shouldReloadManagedPreview = this.#lastAppliedReloadKey !== undefined && !reloadAlreadyApplied
        this.#lastAppliedReloadKey = nextReloadKey
        this.reloadNonce.set(nextReloadKey)

        if (shouldReloadManagedPreview) {
          const conversationId = this.conversationId()
          const serviceId = this.activeServiceId()
          if (isNonEmptyString(conversationId) && isNonEmptyString(serviceId)) {
            this.resetFrameState()
            void this.loadManagedPreviewSession(conversationId, serviceId)
          }
        }
      })
    })
  }

  ngOnDestroy(): void {
    this.#managedPreviewRequestId += 1
    this.stopDeviceViewportResize()
    this.destroyFrameListeners()
  }

  createManagedServicesBrowserController(
    sandboxService: ClawXpertManagedServicesSandboxApi,
    options: Omit<ClawXpertManagedServicesBrowserControllerOptions, 'conversationId'> = {}
  ) {
    return createClawXpertManagedServicesBrowserController(sandboxService, {
      conversationId: this.conversationId(),
      ...options
    })
  }

  async navigateFromAddressEvent(event: Event) {
    event.preventDefault()
    await this.navigateToAddress(this.addressValue())
  }

  async navigateToAddress(rawAddress: string, options: BrowserNavigationOptions = {}) {
    if (!options.preserveManagedService) {
      this.clearManagedPreview()
    }

    const address = rawAddress.trim()
    if (!address) {
      this.externalUrl.set(null)
      this.displayUrl.set(null)
      this.addressValue.set('')
      this.resetFrameState()
      this.emitBrowserStateIfRequested(options)
      return
    }

    const normalizedUrl = normalizeAddressUrl(address)
    if (!normalizedUrl) {
      this.#toastr.warning('XP.Chat.ClawXpert.InvalidUrl', {
        Default: 'Enter a valid URL.'
      })
      return
    }

    const nextDisplayUrl = formatBrowserDisplayUrl(normalizedUrl)
    if (this.externalUrl() === normalizedUrl) {
      this.displayUrl.set(nextDisplayUrl)
      this.addressValue.set(nextDisplayUrl)
      this.pushBrowserHistoryIfRequested(nextDisplayUrl, options)
      this.emitBrowserStateIfRequested(options)
      return
    }

    this.externalUrl.set(normalizedUrl)
    this.displayUrl.set(nextDisplayUrl)
    this.addressValue.set(nextDisplayUrl)
    this.resetFrameState()
    this.pushBrowserHistoryIfRequested(nextDisplayUrl, options)
    this.emitBrowserStateIfRequested(options)
  }

  goBack() {
    const history = this.history()
    const index = this.historyIndex()
    if (index <= 0) {
      return
    }

    const nextAddress = history[index - 1]
    this.historyIndex.set(index - 1)
    void this.navigateToAddress(nextAddress, {
      pushHistory: false
    })
  }

  goForward() {
    const history = this.history()
    const index = this.historyIndex()
    if (index < 0 || index >= history.length - 1) {
      return
    }

    const nextAddress = history[index + 1]
    this.historyIndex.set(index + 1)
    void this.navigateToAddress(nextAddress, {
      pushHistory: false
    })
  }

  reloadFrame() {
    this.reloadNonce.update((value) => value + 1)
    this.resetFrameState()
    const conversationId = this.conversationId()
    const serviceId = this.activeServiceId()
    if (isNonEmptyString(conversationId) && isNonEmptyString(serviceId)) {
      void this.loadManagedPreviewSession(conversationId, serviceId)
    }
    this.emitBrowserState()
  }

  forceReload() {
    this.clearCache()
  }

  clearCache() {
    this.cacheBustNonce.update((value) => value + 1)
    this.reloadFrame()
  }

  clearCookies() {
    const iframe = this.frameRef()?.nativeElement
    ignoreBlockedFrameAccess(() => {
      const documentRef = iframe?.contentDocument
      if (!documentRef?.cookie) {
        return
      }

      for (const cookie of documentRef.cookie.split(';')) {
        const name = cookie.split('=')[0]?.trim()
        if (name) {
          documentRef.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`
        }
      }
    })
    this.reloadFrame()
  }

  zoomIn() {
    this.setZoom(this.zoomLevel() + ZOOM_STEP)
  }

  zoomOut() {
    this.setZoom(this.zoomLevel() - ZOOM_STEP)
  }

  setZoom(value: number) {
    this.zoomLevel.set(clampZoomLevel(value))
    this.emitBrowserState()
  }

  toggleDeviceToolbar() {
    this.deviceToolbar.update((value) => !value)
    this.emitBrowserState()
  }

  closeDeviceToolbar() {
    this.deviceToolbar.set(false)
    this.emitBrowserState()
  }

  setDeviceViewportWidth(value: unknown) {
    this.deviceViewportWidth.set(clampDeviceViewportSize(value, this.deviceViewportWidth()))
    this.selectedDevicePresetId.set(RESPONSIVE_DEVICE_PRESET_ID)
  }

  setDeviceViewportHeight(value: unknown) {
    this.deviceViewportHeight.set(clampDeviceViewportSize(value, this.deviceViewportHeight()))
    this.selectedDevicePresetId.set(RESPONSIVE_DEVICE_PRESET_ID)
  }

  setDeviceViewportWidthFromEvent(event: Event) {
    this.setDeviceViewportWidth(this.readInputEventValue(event, this.deviceViewportWidth()))
  }

  setDeviceViewportHeightFromEvent(event: Event) {
    this.setDeviceViewportHeight(this.readInputEventValue(event, this.deviceViewportHeight()))
  }

  rotateDeviceViewport() {
    const width = this.deviceViewportWidth()
    this.deviceViewportWidth.set(this.deviceViewportHeight())
    this.deviceViewportHeight.set(width)
  }

  applyDeviceViewportPreset(presetId: string) {
    const preset = this.deviceViewportPresets.find((item) => item.id === presetId)
    if (!preset) {
      return
    }

    this.selectedDevicePresetId.set(preset.id)
    this.deviceViewportWidth.set(preset.width)
    this.deviceViewportHeight.set(preset.height)
  }

  startDeviceViewportResize(event: MouseEvent | TouchEvent, handle: DeviceViewportResizeHandle) {
    event.preventDefault()
    event.stopPropagation()

    const startPointer = this.readPointerEventPosition(event)
    if (!startPointer) {
      return
    }

    this.stopDeviceViewportResize()

    const startWidth = this.deviceViewportWidth()
    const startHeight = this.deviceViewportHeight()
    const handleMove = (moveEvent: MouseEvent | TouchEvent) => {
      const currentPointer = this.readPointerEventPosition(moveEvent)
      if (!currentPointer) {
        return
      }

      moveEvent.preventDefault()
      this.selectedDevicePresetId.set(RESPONSIVE_DEVICE_PRESET_ID)

      if (handle === 'left' || handle === 'corner') {
        this.deviceViewportWidth.set(
          clampDeviceViewportSize(startWidth + startPointer.x - currentPointer.x, startWidth)
        )
      }

      if (handle === 'bottom' || handle === 'corner') {
        this.deviceViewportHeight.set(
          clampDeviceViewportSize(startHeight + currentPointer.y - startPointer.y, startHeight)
        )
      }
    }
    const handleEnd = () => {
      this.stopDeviceViewportResize()
    }

    this.#document.addEventListener('mousemove', handleMove)
    this.#document.addEventListener('touchmove', handleMove)
    this.#document.addEventListener('mouseup', handleEnd)
    this.#document.addEventListener('touchend', handleEnd)
    this.#document.addEventListener('touchcancel', handleEnd)
    this.#deviceViewportResizeCleanup = () => {
      this.#document.removeEventListener('mousemove', handleMove)
      this.#document.removeEventListener('touchmove', handleMove)
      this.#document.removeEventListener('mouseup', handleEnd)
      this.#document.removeEventListener('touchend', handleEnd)
      this.#document.removeEventListener('touchcancel', handleEnd)
    }
  }

  openExternal() {
    const openableUrl = this.openableUrl()
    if (!openableUrl) {
      return
    }

    globalThis.open(openableUrl, '_blank', 'noopener,noreferrer')
  }

  toggleInspectMode() {
    this.mode.update((mode) => (mode === 'inspect' ? 'browse' : 'inspect'))
    if (this.mode() === 'browse') {
      this.resetOverlayTargets()
      return
    }

    this.handleFrameLoad()
  }

  handleFrameLoad() {
    this.destroyFrameListeners()
    this.resetOverlayTargets()
    const iframe = this.frameRef()?.nativeElement
    const context = this.buildElementReferenceContext()
    if (!iframe || !context) {
      return
    }

    let documentRef: Document | null = null
    ignoreBlockedFrameAccess(() => {
      documentRef = iframe.contentDocument
    })
    if (!documentRef) {
      return
    }

    const updateHover = (event: MouseEvent) => {
      const target = readTargetElement(event.target)
      if (this.mode() !== 'inspect') {
        return
      }

      if (!target) {
        this.clearHoveredTarget()
        return
      }

      const overlayTarget = this.createOverlayTarget(context, target)
      if (!overlayTarget) {
        this.clearHoveredTarget()
        return
      }
      const overlay = this.buildOverlay(overlayTarget)
      this.#hoveredTarget = overlayTarget
      if (overlay) {
        this.hoveredOverlay.set(overlay)
      } else if (!overlayTarget.element.isConnected) {
        this.clearHoveredTarget()
      }
      this.ensureOverlaySyncLoop(documentRef.defaultView)
    }

    const clearHover = (event: MouseEvent) => {
      const relatedTarget = readTargetElement(event.relatedTarget)
      if (relatedTarget && documentRef.contains(relatedTarget)) {
        return
      }

      this.clearHoveredTarget()
    }

    const selectElement = (event: MouseEvent) => {
      const target = readTargetElement(event.target)
      if (this.mode() !== 'inspect' || !target) {
        return
      }

      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()

      const overlayTarget = this.createOverlayTarget(context, target)
      if (!overlayTarget) {
        return
      }
      const overlay = this.buildOverlayForTarget(overlayTarget)
      if (!overlay) {
        return
      }

      this.#selectedTarget = overlayTarget
      this.selectedOverlay.set(overlay)
      this.clearHoveredTarget()
      this.mode.set('browse')
      this.ensureOverlaySyncLoop(documentRef.defaultView)
      this.referenceRequest.emit(overlay.reference)
    }

    const syncOverlays = () => {
      this.refreshTrackedOverlays()
    }
    const frameWindow = documentRef.defaultView

    documentRef.addEventListener('mousemove', updateHover, true)
    documentRef.addEventListener('mouseover', updateHover, true)
    documentRef.addEventListener('pointermove', updateHover, true)
    documentRef.addEventListener('mouseleave', clearHover, true)
    documentRef.addEventListener('pointerleave', clearHover, true)
    documentRef.addEventListener('click', selectElement, true)
    documentRef.addEventListener('scroll', syncOverlays, true)
    safelyAddFrameWindowEventListener(frameWindow, 'scroll', syncOverlays, true)
    safelyAddFrameWindowEventListener(frameWindow, 'resize', syncOverlays)

    this.#frameCleanup = () => {
      documentRef.removeEventListener('mousemove', updateHover, true)
      documentRef.removeEventListener('mouseover', updateHover, true)
      documentRef.removeEventListener('pointermove', updateHover, true)
      documentRef.removeEventListener('mouseleave', clearHover, true)
      documentRef.removeEventListener('pointerleave', clearHover, true)
      documentRef.removeEventListener('click', selectElement, true)
      documentRef.removeEventListener('scroll', syncOverlays, true)
      safelyRemoveFrameWindowEventListener(frameWindow, 'scroll', syncOverlays, true)
      safelyRemoveFrameWindowEventListener(frameWindow, 'resize', syncOverlays)
    }
  }

  private createOverlayTarget(context: ElementReferenceContext, element: Element): PreviewOverlayTarget | null {
    if (!element.isConnected) {
      return null
    }

    const reference = buildElementReference(context, element)
    if (!reference) {
      return null
    }

    return {
      context,
      element,
      reference
    }
  }

  private buildOverlay(target: PreviewOverlayTarget): PreviewOverlay | null {
    const { element, reference } = target
    if (!element.isConnected) {
      return null
    }

    const rect = element.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) {
      return null
    }

    return {
      height: rect.height,
      label: reference.label || `${reference.tagName} ${reference.selector}`,
      left: rect.left,
      reference,
      top: rect.top,
      width: rect.width
    }
  }

  private buildOverlayForTarget(target: PreviewOverlayTarget | null) {
    return target ? this.buildOverlay(target) : null
  }

  private buildElementReferenceContext(): ElementReferenceContext | null {
    const pageUrl = this.openableUrl()
    if (!pageUrl) {
      return null
    }

    return {
      pageUrl,
      serviceId: 'browser-url'
    }
  }

  private clearHoveredTarget() {
    this.#hoveredTarget = null
    this.hoveredOverlay.set(null)
    this.stopOverlaySyncLoopIfIdle()
  }

  private destroyFrameListeners() {
    this.#frameCleanup?.()
    this.#frameCleanup = null
    this.stopOverlaySyncLoop()
  }

  private ensureOverlaySyncLoop(frameWindow: Window | null) {
    if (!frameWindow) {
      return
    }

    this.#frameSyncWindow = frameWindow
    if (this.#frameSyncRequestId !== null) {
      return
    }

    const tick = () => {
      this.#frameSyncRequestId = null
      this.refreshTrackedOverlays()

      if (!this.#hoveredTarget && !this.#selectedTarget) {
        this.#frameSyncWindow = null
        return
      }

      this.#frameSyncRequestId = safelyRequestFrameAnimationFrame(frameWindow, tick)
      if (this.#frameSyncRequestId === null) {
        this.#frameSyncWindow = null
      }
    }

    this.#frameSyncRequestId = safelyRequestFrameAnimationFrame(frameWindow, tick)
    if (this.#frameSyncRequestId === null) {
      this.#frameSyncWindow = null
    }
  }

  private refreshTrackedOverlays() {
    const hoveredTarget = this.#hoveredTarget
    if (!hoveredTarget) {
      this.hoveredOverlay.set(null)
    } else {
      const hoveredOverlay = this.buildOverlay(hoveredTarget)
      if (hoveredOverlay) {
        this.hoveredOverlay.set(hoveredOverlay)
      } else if (!hoveredTarget.element.isConnected) {
        this.#hoveredTarget = null
        this.hoveredOverlay.set(null)
      }
    }

    const selectedTarget = this.#selectedTarget
    if (!selectedTarget) {
      this.selectedOverlay.set(null)
    } else {
      const selectedOverlay = this.buildOverlay(selectedTarget)
      if (selectedOverlay) {
        this.selectedOverlay.set(selectedOverlay)
      } else if (!selectedTarget.element.isConnected) {
        this.#selectedTarget = null
        this.selectedOverlay.set(null)
      }
    }

    this.stopOverlaySyncLoopIfIdle()
  }

  private resetOverlayTargets() {
    this.#hoveredTarget = null
    this.#selectedTarget = null
    this.hoveredOverlay.set(null)
    this.selectedOverlay.set(null)
    this.stopOverlaySyncLoop()
  }

  private stopOverlaySyncLoop() {
    if (this.#frameSyncRequestId !== null) {
      safelyCancelFrameAnimationFrame(this.#frameSyncWindow, this.#frameSyncRequestId)
      this.#frameSyncRequestId = null
    }

    this.#frameSyncWindow = null
  }

  private stopOverlaySyncLoopIfIdle() {
    if (!this.#hoveredTarget && !this.#selectedTarget) {
      this.stopOverlaySyncLoop()
    }
  }

  private resetFrameState() {
    this.destroyFrameListeners()
    this.resetOverlayTargets()
  }

  private pushBrowserHistoryIfRequested(address: string, options: BrowserNavigationOptions) {
    if (options.pushHistory === false) {
      return
    }

    const currentHistory = this.history()
    const currentIndex = this.historyIndex()
    if (currentIndex >= 0 && currentHistory[currentIndex] === address) {
      return
    }

    const nextHistory = [...currentHistory.slice(0, currentIndex + 1), address]
    this.history.set(nextHistory)
    this.historyIndex.set(nextHistory.length - 1)
  }

  private emitBrowserStateIfRequested(options: BrowserNavigationOptions) {
    if (options.emitState === false) {
      return
    }

    this.emitBrowserState()
  }

  private emitBrowserState() {
    const displayUrl = this.displayUrl()
    this.browserStateChange.emit({
      deviceToolbarVisible: this.deviceToolbar(),
      displayUrl,
      reloadKey: this.reloadNonce(),
      serviceId: this.activeServiceId(),
      url: this.externalUrl() ?? displayUrl,
      zoom: this.zoomLevel()
    })
  }

  private clearManagedPreview() {
    this.#managedPreviewRequestId += 1
    this.activeServiceId.set(null)
    this.managedPreviewUrl.set(null)
  }

  private async loadManagedPreviewSession(conversationId: string, serviceId: string) {
    const requestId = ++this.#managedPreviewRequestId
    this.managedPreviewUrl.set(null)

    try {
      const session = await firstValueFrom(
        this.#sandboxService.createManagedServicePreviewSession(conversationId, serviceId)
      )
      if (
        requestId !== this.#managedPreviewRequestId ||
        this.conversationId() !== conversationId ||
        this.activeServiceId() !== serviceId
      ) {
        return
      }

      this.managedPreviewUrl.set(session.previewUrl)
    } catch {
      if (requestId !== this.#managedPreviewRequestId) {
        return
      }

      this.#toastr.error('XP.Chat.ClawXpert.PreviewUnavailableDesc')
    }
  }

  private readInputEventValue(event: Event, fallback: number) {
    return event.target instanceof HTMLInputElement ? event.target.value : fallback
  }

  private readPointerEventPosition(event: MouseEvent | TouchEvent): DeviceViewportPointer | null {
    if (event instanceof MouseEvent) {
      return {
        x: event.clientX,
        y: event.clientY
      }
    }

    const touch = event.touches[0] ?? event.changedTouches[0]
    return touch
      ? {
          x: touch.clientX,
          y: touch.clientY
        }
      : null
  }

  private stopDeviceViewportResize() {
    this.#deviceViewportResizeCleanup?.()
    this.#deviceViewportResizeCleanup = null
  }
}

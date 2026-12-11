import type { TChatElementReference } from '@xpert-ai/contracts'

export type PreviewOverlay = {
  height: number
  label: string
  left: number
  reference: TChatElementReference
  top: number
  width: number
}

export type PreviewOverlayTarget = {
  context: ElementReferenceContext
  element: Element
  reference: TChatElementReference
}

export type ClawXpertBrowserStateChange = {
  deviceToolbarVisible?: boolean
  displayUrl?: string | null
  reloadKey?: number
  serviceId?: string | null
  url?: string | null
  zoom?: number
}

export const DEFAULT_ZOOM_LEVEL = 100
export const ZOOM_STEP = 10
export const MIN_ZOOM_LEVEL = 50
export const MAX_ZOOM_LEVEL = 200
export const DEFAULT_DEVICE_VIEWPORT_WIDTH = 405
export const DEFAULT_DEVICE_VIEWPORT_HEIGHT = 506
export const MIN_DEVICE_VIEWPORT_SIZE = 120
export const MAX_DEVICE_VIEWPORT_SIZE = 2000
export const LOCAL_SERVICE_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1'])
export const RESPONSIVE_DEVICE_PRESET_ID = 'responsive'

export type DeviceViewportResizeHandle = 'left' | 'bottom' | 'corner'
export type DeviceViewportPreset = {
  defaultLabel: string
  height: number
  id: string
  labelKey: string
  width: number
}
export type DeviceViewportPointer = {
  x: number
  y: number
}

export const DEVICE_VIEWPORT_PRESETS: readonly DeviceViewportPreset[] = [
  {
    id: RESPONSIVE_DEVICE_PRESET_ID,
    labelKey: 'XP.Chat.ClawXpert.Responsive',
    defaultLabel: 'Responsive',
    width: DEFAULT_DEVICE_VIEWPORT_WIDTH,
    height: DEFAULT_DEVICE_VIEWPORT_HEIGHT
  },
  { id: '4k', labelKey: 'XP.Chat.ClawXpert.DevicePreset4K', defaultLabel: '4K', width: 3840, height: 2160 },
  {
    id: 'laptop-l',
    labelKey: 'XP.Chat.ClawXpert.DevicePresetLaptopL',
    defaultLabel: 'Laptop L',
    width: 1440,
    height: 900
  },
  {
    id: 'laptop',
    labelKey: 'XP.Chat.ClawXpert.DevicePresetLaptop',
    defaultLabel: 'Laptop',
    width: 1280,
    height: 800
  },
  {
    id: 'surface-pro-7',
    labelKey: 'XP.Chat.ClawXpert.DevicePresetSurfacePro7',
    defaultLabel: 'Surface Pro 7',
    width: 912,
    height: 1368
  },
  {
    id: 'ipad-air',
    labelKey: 'XP.Chat.ClawXpert.DevicePresetIPadAir',
    defaultLabel: 'iPad Air',
    width: 820,
    height: 1180
  },
  {
    id: 'ipad-mini',
    labelKey: 'XP.Chat.ClawXpert.DevicePresetIPadMini',
    defaultLabel: 'iPad Mini',
    width: 768,
    height: 1024
  },
  {
    id: 'surface-duo',
    labelKey: 'XP.Chat.ClawXpert.DevicePresetSurfaceDuo',
    defaultLabel: 'Surface Duo',
    width: 540,
    height: 720
  },
  {
    id: 'iphone-15-pro-max',
    labelKey: 'XP.Chat.ClawXpert.DevicePresetIPhone15ProMax',
    defaultLabel: 'iPhone 15 Pro Max',
    width: 430,
    height: 932
  },
  {
    id: 'pixel-8',
    labelKey: 'XP.Chat.ClawXpert.DevicePresetPixel8',
    defaultLabel: 'Pixel 8',
    width: 412,
    height: 915
  },
  {
    id: 'iphone-15-pro',
    labelKey: 'XP.Chat.ClawXpert.DevicePresetIPhone15Pro',
    defaultLabel: 'iPhone 15 Pro',
    width: 393,
    height: 852
  },
  {
    id: 'samsung-galaxy-s24-ultra',
    labelKey: 'XP.Chat.ClawXpert.DevicePresetSamsungGalaxyS24Ultra',
    defaultLabel: 'Samsung Galaxy S24 Ultra',
    width: 384,
    height: 824
  },
  {
    id: 'iphone-se',
    labelKey: 'XP.Chat.ClawXpert.DevicePresetIPhoneSE',
    defaultLabel: 'iPhone SE',
    width: 375,
    height: 667
  }
]

export type BrowserNavigationOptions = {
  emitState?: boolean
  preserveManagedService?: boolean
  pushHistory?: boolean
}

export type ElementReferenceContext = {
  pageUrl?: string
  serviceId: string
}

export function sameOriginApiProxyUrl(rawUrl: string, apiBaseUrl: string): string {
  if (!rawUrl || !apiBaseUrl) {
    return rawUrl
  }

  try {
    const url = new URL(rawUrl)
    const apiUrl = new URL(apiBaseUrl)
    const browserOrigin = globalThis.location?.origin
    if (
      url.origin === apiUrl.origin &&
      url.pathname.startsWith('/api/') &&
      browserOrigin &&
      url.origin !== browserOrigin
    ) {
      return `${url.pathname}${url.search}${url.hash}`
    }
  } catch {
    return rawUrl
  }

  return rawUrl
}

export function clampZoomLevel(value: number | null | undefined) {
  const nextValue = typeof value === 'number' && Number.isFinite(value) ? value : DEFAULT_ZOOM_LEVEL
  return Math.min(MAX_ZOOM_LEVEL, Math.max(MIN_ZOOM_LEVEL, Math.round(nextValue)))
}

export function clampDeviceViewportSize(value: unknown, fallback: number) {
  const numericValue =
    typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : fallback
  const nextValue = Number.isFinite(numericValue) ? numericValue : fallback
  return Math.min(MAX_DEVICE_VIEWPORT_SIZE, Math.max(MIN_DEVICE_VIEWPORT_SIZE, Math.round(nextValue)))
}

export function hasUrlScheme(value: string) {
  return /^[a-z][a-z\d+.-]*:\/\//i.test(value)
}

export function normalizeAddressUrl(rawValue: string): string | null {
  const value = rawValue.trim()
  if (!value) {
    return null
  }

  const normalizedValue = hasUrlScheme(value)
    ? value
    : LOCAL_SERVICE_HOSTS.has(value.split(/[/:]/)[0] ?? '')
      ? `http://${value}`
      : `https://${value}`

  try {
    return new URL(normalizedValue).toString()
  } catch {
    return null
  }
}

export function formatBrowserDisplayUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl)
    const host = url.port ? `${url.hostname}:${url.port}` : url.hostname
    const path = `${url.pathname}${url.search}${url.hash}`
    if (LOCAL_SERVICE_HOSTS.has(url.hostname)) {
      return path === '/' ? host : `${host}${path}`
    }

    return url.toString()
  } catch {
    return rawUrl
  }
}

export function appendBrowserCacheKey(rawUrl: string, reloadNonce: number, cacheBustNonce: number): string {
  if (!reloadNonce && !cacheBustNonce) {
    return rawUrl
  }

  try {
    const url = new URL(rawUrl)
    if (reloadNonce) {
      url.searchParams.set('__clawxpert_reload', String(reloadNonce))
    }
    if (cacheBustNonce) {
      url.searchParams.set('__clawxpert_cache', String(cacheBustNonce))
    }

    return url.toString()
  } catch {
    const params = new URLSearchParams()
    if (reloadNonce) {
      params.set('__clawxpert_reload', String(reloadNonce))
    }
    if (cacheBustNonce) {
      params.set('__clawxpert_cache', String(cacheBustNonce))
    }

    const separator = rawUrl.includes('?') ? '&' : '?'
    return `${rawUrl}${separator}${params.toString()}`
  }
}

export function isNonEmptyString(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

export function readTargetElement(value: EventTarget | null): Element | null {
  if (!value || typeof value !== 'object' || !('nodeType' in value) || value.nodeType !== 1) {
    return null
  }

  return value as Element
}

export function ignoreBlockedFrameAccess(callback: () => void) {
  try {
    callback()
  } catch {
    // A preview iframe can navigate cross-origin before Angular destroys the component.
  }
}

export function safelyAddFrameWindowEventListener(
  frameWindow: Window | null,
  type: string,
  listener: EventListenerOrEventListenerObject,
  options?: boolean | AddEventListenerOptions
) {
  ignoreBlockedFrameAccess(() => {
    frameWindow?.addEventListener(type, listener, options)
  })
}

export function safelyRemoveFrameWindowEventListener(
  frameWindow: Window | null,
  type: string,
  listener: EventListenerOrEventListenerObject,
  options?: boolean | EventListenerOptions
) {
  ignoreBlockedFrameAccess(() => {
    frameWindow?.removeEventListener(type, listener, options)
  })
}

export function safelyRequestFrameAnimationFrame(
  frameWindow: Window | null,
  callback: FrameRequestCallback
): number | null {
  let requestId: number | null = null

  ignoreBlockedFrameAccess(() => {
    requestId = frameWindow?.requestAnimationFrame(callback) ?? null
  })

  return requestId
}

export function safelyCancelFrameAnimationFrame(frameWindow: Window | null, requestId: number) {
  ignoreBlockedFrameAccess(() => {
    frameWindow?.cancelAnimationFrame(requestId)
  })
}

export function truncateValue(value: string, limit: number): string {
  return value.length <= limit ? value : `${value.slice(0, Math.max(0, limit - 3))}...`
}

export function normalizeInlineText(value: string | null | undefined): string {
  if (!value) {
    return ''
  }

  return value.replace(/\s+/g, ' ').trim()
}

export function escapeCssIdentifier(value: string): string {
  if (typeof globalThis.CSS !== 'undefined' && typeof globalThis.CSS.escape === 'function') {
    return globalThis.CSS.escape(value)
  }

  return value.replace(/([!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~ ])/g, '\\$1')
}

export function buildSelectorSegment(element: Element): string {
  const tagName = element.tagName.toLowerCase()
  const elementId = element.getAttribute('id')
  if (isNonEmptyString(elementId)) {
    return `#${escapeCssIdentifier(elementId)}`
  }

  const classNames = Array.from(element.classList)
    .filter((className) => className.trim().length > 0)
    .slice(0, 2)
    .map((className) => `.${escapeCssIdentifier(className)}`)
    .join('')

  const parent = element.parentElement
  if (!parent) {
    return `${tagName}${classNames}`
  }

  const sameTagSiblings = Array.from(parent.children).filter((child) => child.tagName === element.tagName)
  if (sameTagSiblings.length <= 1) {
    return `${tagName}${classNames}`
  }

  const position = sameTagSiblings.indexOf(element) + 1
  return `${tagName}${classNames}:nth-of-type(${position})`
}

export function buildUniqueSelector(element: Element): string {
  const segments: string[] = []
  let current: Element | null = element

  while (current && current.tagName.toLowerCase() !== 'html') {
    segments.unshift(buildSelectorSegment(current))
    const selector = segments.join(' > ')

    try {
      if (current.ownerDocument.querySelectorAll(selector).length === 1) {
        return selector
      }
    } catch {
      // Ignore invalid intermediate selectors and continue walking upward.
    }

    current = current.parentElement
  }

  return segments.join(' > ')
}

export function buildElementLabel(element: Element, selector: string): string {
  const ariaLabel = element.getAttribute('aria-label')
  if (isNonEmptyString(ariaLabel)) {
    return `${element.tagName.toLowerCase()} "${truncateValue(ariaLabel.trim(), 48)}"`
  }

  const text = normalizeInlineText(element.textContent)
  if (text) {
    return `${element.tagName.toLowerCase()} "${truncateValue(text, 48)}"`
  }

  return `${element.tagName.toLowerCase()} ${selector}`
}

export function buildElementReference(
  context: ElementReferenceContext,
  element: Element
): TChatElementReference | null {
  if (!context.serviceId) {
    return null
  }

  const documentRef = element.ownerDocument
  const pageUrl = context.pageUrl ?? documentRef.location?.href
  if (!isNonEmptyString(pageUrl)) {
    return null
  }

  const selector = buildUniqueSelector(element)
  const attributes = Array.from(element.attributes).map(({ name, value }) => ({
    name,
    value: truncateValue(value, 300)
  }))
  const text = normalizeInlineText(element.textContent)

  return {
    attributes,
    label: buildElementLabel(element, selector),
    outerHtml: truncateValue(element.outerHTML, 4000),
    pageTitle: normalizeInlineText(documentRef.title) || undefined,
    pageUrl,
    role: element.getAttribute('role') || undefined,
    selector,
    serviceId: context.serviceId,
    tagName: element.tagName.toLowerCase(),
    text: truncateValue(text || element.tagName.toLowerCase(), 1000),
    type: 'element'
  }
}

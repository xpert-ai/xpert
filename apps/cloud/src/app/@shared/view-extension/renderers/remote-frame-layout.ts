import { InjectionToken, signal } from '@angular/core'

/** Opt in only for tabs that keep their frame attached and implement the ready/init handshake. */
export const RETAINED_VIEW_TAB = new InjectionToken<boolean>('Retained view tab')

/** The frame's ready message precedes the host's theme delivery. Allow a paint
 * after init, cancelling pending reveals if the document is replaced. */
export class RemoteFramePaint {
  readonly painted = signal(false)
  private pending: number | null = null
  private timeout: number | undefined

  waitForInit(onTimeout: () => void) {
    this.timeout = window.setTimeout(onTimeout, 15_000)
  }

  afterInit() {
    window.clearTimeout(this.timeout)
    if (this.painted() || this.pending !== null) return
    this.pending = window.requestAnimationFrame(() => {
      this.pending = window.requestAnimationFrame(() => {
        this.pending = null
        this.painted.set(true)
      })
    })
  }

  reset() {
    window.clearTimeout(this.timeout)
    if (this.pending !== null) window.cancelAnimationFrame(this.pending)
    this.pending = null
    this.painted.set(false)
  }
}

export function getAvailableFrameHeight(frame?: HTMLIFrameElement, fillAvailableHeight = false) {
  if (typeof window === 'undefined') {
    return 720
  }
  const viewportHeight = Math.floor(window.visualViewport?.height ?? window.innerHeight ?? 720)
  const frameTop = frame ? Math.max(0, frame.getBoundingClientRect().top) : 0
  if (fillAvailableHeight && frame) {
    const hostOutletBottom = frame.closest('xp-extension-host-outlet')?.getBoundingClientRect().bottom
    const boundaryBottom =
      typeof hostOutletBottom === 'number' && Number.isFinite(hostOutletBottom)
        ? Math.min(viewportHeight, Math.max(frameTop, hostOutletBottom))
        : viewportHeight - 24

    return Math.max(520, Math.floor(boundaryBottom - frameTop))
  }

  return Math.max(520, viewportHeight - frameTop - 24)
}

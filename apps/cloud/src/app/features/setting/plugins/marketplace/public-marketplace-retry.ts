export const PUBLIC_MARKETPLACE_RETRY_MS = 60_000
export const PUBLIC_MARKETPLACE_MAX_RETRIES = 2

export class PublicMarketplaceRetry {
  private scope: string | undefined
  private attempts = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private destroyed = false

  update(scope: string, enabled: boolean, hasSnapshot: boolean, error: unknown, retry: () => void) {
    this.cancel()
    if (scope !== this.scope || hasSnapshot) this.attempts = 0
    this.scope = scope
    if (this.destroyed || !enabled || hasSnapshot || this.attempts >= PUBLIC_MARKETPLACE_MAX_RETRIES) return
    if (!error || typeof error !== 'object' || !('status' in error) || (error.status !== 0 && error.status !== 503))
      return
    this.timer = setTimeout(() => {
      this.timer = undefined
      this.attempts++
      retry()
    }, PUBLIC_MARKETPLACE_RETRY_MS)
  }

  reset() {
    this.cancel()
    this.attempts = 0
  }

  destroy() {
    this.cancel()
    this.destroyed = true
  }

  private cancel() {
    clearTimeout(this.timer)
    this.timer = undefined
  }
}

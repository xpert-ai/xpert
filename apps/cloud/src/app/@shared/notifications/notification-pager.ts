import { computed, signal } from '@angular/core'

export const PAGE_SIZE = 10
// Both list endpoints validate offsets with notificationPageSchema.
const MAX_PAGE_OFFSET = 100_000

interface Page<T> {
  items: T[]
  nextOffset: number | null
  total?: number
}

export class NotificationPager<T> {
  readonly items = signal<T[]>([])
  readonly total = signal(0)
  readonly pageOffsets = signal<number[]>([0])
  readonly page = computed(() => this.pageOffsets().length)
  private readonly state = signal<'idle' | 'refreshing' | 'navigating'>('idle')
  readonly loading = computed(() => this.state() !== 'idle')
  readonly navigating = computed(() => this.state() === 'navigating')
  readonly failed = signal(false)
  private readonly nextOffset = signal<number | null>(null)
  readonly hasMore = computed(() => this.nextOffset() !== null)
  private generation = 0
  private pendingRefresh = false
  private failedTarget?: number[]

  constructor(private readonly fetchPage: (offset: number) => Promise<Page<T>>) {}

  previous() {
    if (!this.navigating() && this.page() > 1) return this.load(this.pageOffsets().slice(0, -1))
  }

  next() {
    const offset = this.nextOffset()
    if (!this.navigating() && offset !== null) return this.load([...this.pageOffsets(), offset])
  }

  refresh() {
    if (this.loading()) {
      this.pendingRefresh = true
      return
    }
    return this.load()
  }

  retry() {
    if (!this.navigating()) return this.load(this.failedTarget ?? this.pageOffsets())
  }

  dispose() {
    this.generation++
    this.pendingRefresh = false
  }

  // Only explicit navigation may supersede a live refresh. Snapshots follow the committed page.
  private async load(target?: number[]) {
    const request = ++this.generation
    const offsets = target ?? this.pageOffsets()
    const offset = offsets[offsets.length - 1]
    this.pendingRefresh = false
    this.state.set(target ? 'navigating' : 'refreshing')
    if (target && this.failedTarget?.at(-1) !== offset) {
      this.failedTarget = undefined
      this.failed.set(false)
    }
    try {
      const { items, nextOffset, total } = await this.fetchPage(offset)
      if (request !== this.generation) return
      this.items.set(items)
      this.total.set(total ?? 0)
      this.pageOffsets.set(offsets)
      this.nextOffset.set(
        nextOffset !== null && Number.isInteger(nextOffset) && nextOffset > offset && nextOffset <= MAX_PAGE_OFFSET
          ? nextOffset
          : null
      )
      if (target) this.failedTarget = undefined
      this.failed.set(!!this.failedTarget)
    } catch {
      if (request !== this.generation) return
      if (target && target !== this.pageOffsets()) this.failedTarget = target
      this.failed.set(true)
    } finally {
      if (request === this.generation) {
        this.state.set('idle')
        if (this.pendingRefresh) void this.refresh()
      }
    }
  }
}

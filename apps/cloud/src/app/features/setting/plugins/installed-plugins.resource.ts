import { signal } from '@angular/core'
import type { IPluginDescriptor } from '@xpert-ai/contracts'
import { Observable, Subscription, take } from 'rxjs'
import { pluginVersionCheckKey } from './plugin-version-checks'

/** Keep cards mounted during refresh; serialize reads and fence responses across contexts. */
export class InstalledPluginsResource {
  readonly context = signal<string | null>(null)
  readonly value = signal<IPluginDescriptor[]>([])
  readonly loading = signal(false)
  readonly hasValue = signal(false)
  readonly error = signal<unknown>(null)
  private subscription?: Subscription
  private timer?: ReturnType<typeof setTimeout>
  private revision = 0
  private queued = false
  private destroyed = false

  constructor(
    private readonly fetchPlugins: () => Observable<IPluginDescriptor[]>,
    private readonly onRefreshError: (error: unknown) => void
  ) {}

  setContext(context: string) {
    if (this.destroyed || this.context() === context) return
    this.cancel()
    this.context.set(context)
    this.value.set([])
    this.hasValue.set(false)
    this.read()
  }

  reload() {
    if (this.destroyed) return
    this.queued = true
    if (!this.loading() && !this.timer) {
      this.timer = setTimeout(() => {
        this.timer = undefined
        this.read()
      }, 100)
    }
  }

  destroy() {
    this.destroyed = true
    this.cancel()
  }

  private cancel() {
    this.revision++
    clearTimeout(this.timer)
    this.timer = undefined
    this.queued = false
    this.subscription?.unsubscribe()
  }

  private read() {
    const revision = this.revision
    this.queued = false
    this.loading.set(true)
    this.error.set(null)
    const finish = () => {
      if (this.destroyed || revision !== this.revision) return
      this.loading.set(false)
      if (this.queued) this.reload()
    }
    this.subscription = this.fetchPlugins()
      .pipe(take(1))
      .subscribe({
        next: (plugins) => {
          if (this.destroyed || revision !== this.revision) return
          const remaining = new Map(plugins.map((plugin) => [pluginVersionCheckKey(plugin), plugin]))
          const ordered: IPluginDescriptor[] = []
          for (const previous of this.value()) {
            const key = pluginVersionCheckKey(previous)
            const plugin = remaining.get(key)
            if (plugin) ordered.push(plugin)
            remaining.delete(key)
          }
          this.value.set([...ordered, ...remaining.values()])
          this.hasValue.set(true)
        },
        error: (error: unknown) => {
          if (this.destroyed || revision !== this.revision) return
          this.error.set(error)
          if (this.hasValue()) this.onRefreshError(error)
          finish()
        },
        complete: finish
      })
  }
}

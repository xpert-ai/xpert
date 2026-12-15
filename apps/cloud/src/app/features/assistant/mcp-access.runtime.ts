import { HttpClient } from '@angular/common/http'
import { DestroyRef, Injector, Signal, effect, inject } from '@angular/core'
import type { ChatKitOptions, WorkspaceConnectorConnectHandler } from '@xpert-ai/chatkit-types'
import { firstValueFrom, fromEvent, takeUntil } from 'rxjs'
import { API_XPERT_TOOLSET } from '../../@core/constants/app.constants'

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i

export function injectMcpAccess(
  assistantId: Signal<string | null>,
  session: Signal<string | null>,
  connect: WorkspaceConnectorConnectHandler,
  refresh: (threadId: string | null) => Promise<void> | void
) {
  const injector = inject(Injector)
  const destroy = inject(DestroyRef)
  let thread: string | null = null
  let active: { controller: AbortController; current: () => boolean } | undefined

  function reset() {
    active?.controller.abort()
    active = undefined
  }
  destroy.onDestroy(reset)
  effect(() => {
    session()
    assistantId()
    if (active && !active.current()) reset()
  })
  function threadChanged(id: string | null) {
    if (thread !== id) reset()
    thread = id
  }

  // A2UI may deliver (actionId, context) or the public Action object. Neither is a
  // trusted source for an OAuth redirect, a Connector binding, or the outcome.
  const onAction: NonNullable<ChatKitOptions['widgets']>['onAction'] = async (action, item) => {
    const name = typeof action === 'string' ? action : action?.type
    const data: unknown = typeof action === 'string' ? item : action?.payload
    const assistant = assistantId()
    const key = session()
    if (
      name !== 'mcp.access.login' ||
      !assistant ||
      !key ||
      destroy.destroyed ||
      !data ||
      typeof data !== 'object' ||
      !('widgetId' in data) ||
      typeof data.widgetId !== 'string' ||
      !uuid.test(data.widgetId) ||
      !('nonce' in data) ||
      typeof data.nonce !== 'string' ||
      !uuid.test(data.nonce)
    )
      return
    if (!('launchType' in data) || (data.launchType !== 'oauth' && data.launchType !== 'connector')) return
    const connector = data.launchType === 'connector'
    reset()
    const controller = new AbortController()
    const { signal } = controller
    const current = () => !signal.aborted && session() === key && assistantId() === assistant && !destroy.destroyed
    active = { controller, current }
    const base =
      API_XPERT_TOOLSET +
      '/mcp-consumer/discovery/' +
      encodeURIComponent(assistant) +
      '/cards/' +
      data.widgetId +
      '/' +
      data.nonce
    const post = <T>(path: string) =>
      firstValueFrom(
        injector
          .get(HttpClient)
          .post<T>(base + path, {})
          .pipe(takeUntil(fromEvent(signal, 'abort')))
      )
    // Focus is only a hint. The server checks the actual grant and the paused task.
    // The card also offers a manual check if focus returns before consent completes.
    async function returned() {
      if (!current()) return
      try {
        await post('/return')
      } catch {
        // Another tab may have advanced or cancelled this card. Reload the authoritative state.
      } finally {
        if (current()) {
          reset()
          await refresh(thread)
        }
      }
    }

    // Reserve a window within the click gesture, before the signed-in request.
    const popup = connector ? null : window.open('about:blank', '_blank')
    let opened = false
    if (popup) popup.opener = null
    try {
      const launch = await post<{ url?: string; bindingId?: string }>('/launch')
      if (!current()) return
      if (connector && launch.bindingId) {
        const result = await connect({ assistantId: assistant, bindingId: launch.bindingId })
        if (result.status === 'connected') await returned()
        return
      }
      if (!connector && launch.url && popup && !popup.closed) {
        const url = new URL(launch.url)
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return
        popup.location.replace(url.href)
        opened = true
        window.addEventListener(
          'focus',
          () =>
            void returned().catch(() => {
              // The manual check remains available if reloading the thread failed.
            }),
          { once: true, signal }
        )
        return
      }
    } catch {
      if (current()) await refresh(thread)
    } finally {
      if (!opened) {
        popup?.close()
        if (current()) reset()
      }
    }
  }

  return { onAction, threadChanged }
}

import type { RefObject } from 'react'
import type { WorkbenchViewLocation } from '@xpert-ai/contracts'
import { invoke } from '../host'
import { t } from '../i18n'

export type ProjectLeaveGuard = RefObject<(() => Promise<boolean>) | null>
export interface ContentHost {
  navigate: (location?: WorkbenchViewLocation) => Promise<boolean>
  guard: ProjectLeaveGuard
  onSaveError: (failed: boolean) => void
}

// Each editor instance owns its close handshake. A late reply from a previous
// document must never authorize closing the current one.
export function contentBridge(
  sessionId: string,
  resourceId: string | undefined,
  host: ContentHost,
  send: (type: string, body: object) => void,
  visible: () => boolean
) {
  let pending: { id: string; finish: (ready: boolean) => void } | undefined
  const guard = () => {
    if (pending) return Promise.resolve(false)
    return new Promise<boolean>((resolve) => {
      const id = crypto.randomUUID()
      const timer = window.setTimeout(() => pending?.finish(false), 10000)
      pending = {
        id,
        finish(ready) {
          window.clearTimeout(timer)
          pending = undefined
          if (ready && host.guard.current === guard) host.guard.current = null
          host.onSaveError(!ready)
          resolve(ready)
        }
      }
      send('editorEvent', { kind: 'prepareClose', requestId: id, resourceId })
    })
  }
  const beforeUnload = (event: BeforeUnloadEvent) => {
    if (host.guard.current !== guard) return
    event.preventDefault()
    event.returnValue = ''
  }
  window.addEventListener('beforeunload', beforeUnload)
  return {
    dispose() {
      window.removeEventListener('beforeunload', beforeUnload)
      pending?.finish(false)
      if (host.guard.current === guard) host.guard.current = null
    },
    prepared(id: string, ready: unknown) {
      if (pending && pending.id === id) pending.finish(ready === true)
    },
    async command(commandKey: string, payload: unknown) {
      if (commandKey === 'workbench.content.status') {
        if (
          !resourceId ||
          !payload ||
          typeof payload !== 'object' ||
          !('resourceId' in payload) ||
          payload.resourceId !== resourceId ||
          !('dirty' in payload) ||
          typeof payload.dirty !== 'boolean'
        )
          throw new Error(t('Invalid input.'))
        host.guard.current = payload.dirty ? guard : null
        if (!payload.dirty) host.onSaveError(false)
        return { success: true }
      }
      if (commandKey === 'workbench.content.close') return { success: await host.navigate() }
      const result = await invoke('projectContentCommand', { sessionId, commandKey, payload })
      if (!visible()) return { success: false }
      switch (result.kind) {
        case 'navigate':
          return { success: await host.navigate(result.location) }
        case 'resolved':
          return { success: true, navigation: result.navigation }
        case 'copy':
          await navigator.clipboard.writeText(result.text)
          break
        case 'external':
          window.open(result.url, '_blank', 'noopener,noreferrer')
          break
        case 'link':
        case 'copyLink':
          if (result.kind === 'copyLink') await navigator.clipboard.writeText(result.url)
          return { success: true, url: result.url }
      }
      return { success: true }
    }
  }
}

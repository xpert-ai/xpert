import { useEffect, useRef, useState } from 'react'
import {
  parseOpenConversationAction,
  type OpenConversationAction,
  type XpertExtensionViewManifest
} from '@xpert-ai/contracts'
import type { ProjectScope } from '../projects/project-types'
import { contentBridge, type ContentHost } from '../projects/content-bridge'
import type { ProjectViewNavigation, ProjectViewQuery } from '../projects/project-view-types'
import { remoteFile } from './remote-file'
import type { ProfileViewSession } from '../assistant-profile-types'
import { invoke } from '../host'
import { t, useLocale, getLocale } from '../i18n'
import { localizedText } from '../../electron/i18n/index.mjs'
import { ProfileError, ProfileLoading } from './ProfileState'
import { remoteTheme } from './remote-theme'
import { PROFILE_CHANNEL, interactionHeld, isProfileMessage, navigationUrl } from './remote-protocol'
import { SchemaProfileView } from './SchemaProfileView'

export function RemoteProfileView({
  botId,
  scope,
  project,
  query,
  initialViewState,
  onViewState,
  content,
  onProjectNavigation,
  manifest,
  application,
  organizationView,
  active,
  onBusy,
  onOpenConversation,
  onClose
}: {
  active: boolean
  onBusy: (key: string, busy: boolean) => void
  onOpenConversation?: (action: OpenConversationAction) => void
  onClose: () => void
  query?: ProjectViewQuery
  initialViewState?: unknown
  onViewState?: (state: unknown) => void
  content?: ContentHost
  onProjectNavigation?: (target: ProjectViewNavigation) => void
} & (
  | ({ manifest: XpertExtensionViewManifest; application?: never; organizationView?: never } & (
      | { scope: 'personal-inbox'; botId?: never; project?: never }
      | { scope?: never; botId: string; project?: never }
      | { scope: 'project'; project: ProjectScope; botId?: never }
    ))
  | {
      scope: 'applications'
      botId?: never
      project?: never
      manifest?: never
      organizationView?: never
      application: {
        organizationId: string
        mode: 'setup' | 'discover'
        search?: string
        revision?: number
        detailRevision?: number
        toolChoice?: { toolKey: string; toolId: string; toolOwner: string }
        onCommand: (key: string, payload: unknown, sessionId: string) => Promise<unknown>
      }
    }
  | {
      scope: 'organization'
      botId?: never
      project?: never
      manifest?: never
      application?: never
      organizationView: {
        organizationId: string
        slot: string
        viewKey: string
        search?: string
        parameters?: Record<string, unknown>
        revision?: number
        onCommand: (key: string, payload: unknown, sessionId: string) => Promise<unknown>
      }
    }
)) {
  const viewKey =
    scope === 'applications'
      ? 'platform.application-management__' + application.mode
      : scope === 'organization'
        ? organizationView.viewKey
        : manifest.key
  const app = useRef(application)
  app.current = application
  const organization = useRef(organizationView)
  organization.current = organizationView
  const sync = useRef<() => void>(null)
  useEffect(() => {
    sync.current?.()
  }, [
    application?.search,
    application?.revision,
    application?.detailRevision,
    application?.toolChoice,
    organizationView?.search,
    organizationView?.revision,
    organizationView?.parameters
  ])
  const locale = useLocale()
  const frame = useRef<HTMLIFrameElement>(null)
  const callbacks = useRef({ onBusy, onClose, onOpenConversation, onProjectNavigation, onViewState })
  callbacks.current = { onBusy, onClose, onOpenConversation, onProjectNavigation, onViewState }
  const visible = useRef(active)
  visible.current = active
  const pendingInit = useRef<(() => void) | null>(null)
  useEffect(() => {
    if (active) pendingInit.current?.()
  }, [active])
  const [session, setSession] = useState<ProfileViewSession>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [ready, setReady] = useState(false)
  const [retry, setRetry] = useState(0)
  const instanceId = useRef(crypto.randomUUID())
  const viewState = useRef(initialViewState)
  useEffect(() => {
    let disposed = false
    let opened: ProfileViewSession | undefined
    setError('')
    setSession(undefined)
    pendingInit.current = null
    setReady(false)
    instanceId.current = crypto.randomUUID()
    const open =
      scope === 'applications'
        ? invoke('openApplicationView', { organizationId: application.organizationId, mode: application.mode })
        : scope === 'organization'
          ? invoke('openOrganizationView', {
              organizationId: organizationView.organizationId,
              slot: organizationView.slot,
              viewKey: organizationView.viewKey
            })
          : scope === 'project'
            ? invoke('openProjectView', { ...project, viewKey, ...(content ? { content: true } : {}) })
            : invoke('openProfileView', scope ? { scope, viewKey } : { botId: botId!, viewKey })
    const close = (id: string) =>
      invoke(
        scope === 'applications'
          ? 'closeApplicationView'
          : scope === 'organization'
            ? 'closeOrganizationView'
            : scope === 'project'
              ? 'closeProjectView'
              : 'closeProfileView',
        id
      )
    open.then(
      (value) => {
        opened = value
        if (disposed) void close(value.sessionId).catch(() => undefined)
        else setSession(value)
      },
      (error: Error) => {
        if (!disposed) setError(error.message)
      }
    )
    return () => {
      disposed = true
      callbacks.current.onBusy(viewKey, false)
      if (opened) void close(opened.sessionId).catch(() => undefined)
    }
  }, [
    botId,
    scope,
    project?.projectId,
    project?.organizationId,
    application?.organizationId,
    organizationView?.organizationId,
    organizationView?.slot,
    organizationView?.viewKey,
    viewKey,
    content,
    retry
  ])
  useEffect(() => {
    if (!session?.entryUrl) return
    let disposed = false
    let initialized = false
    let pending = 0
    let held = false
    const requests = new Set<string>()
    const instance = instanceId.current
    const busy = () => callbacks.current.onBusy(viewKey, held || pending > 0)
    const send = (type: string, body: object) => {
      if (!disposed)
        frame.current?.contentWindow?.postMessage(
          { channel: PROFILE_CHANNEL, protocolVersion: 1, instanceId: instance, type, ...body },
          '*'
        )
    }
    const library =
      content && session.manifest.slot === 'project.content'
        ? contentBridge(session.sessionId, query?.selectionId, content, send, () => !disposed && visible.current)
        : null
    const init = () =>
      send('init', {
        manifest: session.manifest,
        payload: {},
        initialQuery: app.current
          ? {
              search: app.current.search ?? '',
              parameters: {
                revision: app.current.revision ?? 0,
                detailRevision: app.current.detailRevision ?? 0,
                ...app.current.toolChoice
              }
            }
          : organization.current
            ? {
                search: organization.current.search ?? '',
                parameters: {
                  ...organization.current.parameters,
                  revision: organization.current.revision ?? 0
                }
              }
            : (query ?? {}),
        viewState: viewState.current,
        visible: visible.current,
        runtimeScope: library ? { projectId: project?.projectId } : null,
        locale: getLocale(),
        theme: remoteTheme(),
        active: visible.current,
        debug: { enabled: false }
      })
    sync.current = () => {
      if (initialized) init()
    }
    const timer = window.setTimeout(() => {
      if (!initialized) setError(t('The custom view took too long to load.'))
    }, 15000)
    const listener = async (event: MessageEvent<unknown>) => {
      if (event.source !== frame.current?.contentWindow || !isProfileMessage(event.data)) return
      const message = event.data
      if (message.type === 'ready') {
        if (!initialized && !pendingInit.current) {
          clearTimeout(timer)
          setReady(true)
          setError('')
          const start = () => {
            pendingInit.current = null
            initialized = true
            init()
          }
          // Hidden tabs keep their iframe mounted, but their initial reads must wait until
          // the tab is visible. This preserves the component instance without sending a
          // request that the host intentionally rejects while the tab is inactive.
          if (!visible.current) pendingInit.current = start
          else start()
        }
        return
      }
      if (!initialized || message.instanceId !== instance) return
      if (message.type === 'closePrepared' && message.requestId) {
        library?.prepared(message.requestId, message.ready)
        return
      }
      if (message.type === 'notify') {
        if (visible.current) setNotice(message.message || '')
        return
      }
      if (message.type === 'resize') return
      if (message.type === 'saveViewState') {
        if (JSON.stringify(message.state ?? null).length <= 24000) {
          viewState.current = message.state
          if (visible.current) callbacks.current.onViewState?.(message.state)
        }
        return
      }
      if (!message.requestId || requests.has(message.requestId)) return
      // Hidden tabs retain their UI state but cannot act in the background.
      if (!visible.current) {
        send('error', { requestId: message.requestId, message: t('Open this view before interacting with it.') })
        return
      }
      if (requests.size >= 8) {
        send('error', { requestId: message.requestId, message: t('Please wait for the current operation.') })
        return
      }
      const action = message.type === 'executeAction' || message.type === 'executeFileAction'
      // A decorative preview should never lock the catalog or block closing the dialog.
      const blocking = action && !(scope === 'applications' && message.actionKey === 'cover')
      requests.add(message.requestId)
      if (blocking) {
        pending++
        busy()
      }
      try {
        let result: unknown
        let response = ''
        if (message.type === 'requestData') {
          response = 'data'
          result = await invoke(
            scope === 'applications'
              ? 'applicationViewRequest'
              : scope === 'organization'
                ? 'organizationViewRequest'
                : scope === 'project'
                  ? 'projectViewRequest'
                  : 'profileViewRequest',
            {
              sessionId: session.sessionId,
              operation: 'data',
              query: message.query
            }
          )
        } else if (message.type === 'requestParameterOptions') {
          if (scope === 'applications') throw new Error(t('This profile operation is not available.'))
          response = 'parameterOptions'
          result = await invoke(
            scope === 'organization'
              ? 'organizationViewRequest'
              : scope === 'project'
                ? 'projectViewRequest'
                : 'profileViewRequest',
            {
              sessionId: session.sessionId,
              operation: 'options',
              parameterKey: message.parameterKey,
              query: message.query
            }
          )
        } else if (message.type === 'requestFileAccess' && library) {
          response = 'fileAccessResult'
          result = await invoke('projectViewRequest', {
            sessionId: session.sessionId,
            operation: 'access',
            input: { fileKey: message.fileKey, purpose: message.purpose, targetId: message.targetId }
          })
        } else if (message.type === 'executeFileAction') {
          if (scope !== 'project') throw new Error(t('This profile operation is not available.'))
          response = library ? 'fileActionResult' : 'actionResult'
          result = await invoke('projectViewRequest', {
            sessionId: session.sessionId,
            operation: 'file',
            actionKey: message.actionKey,
            targetId: message.targetId,
            input: message.input,
            parameters: message.parameters,
            file: remoteFile(message.file)
          })
        } else if (action) {
          response = 'actionResult'
          result = await invoke(
            scope === 'applications'
              ? 'applicationViewRequest'
              : scope === 'organization'
                ? 'organizationViewRequest'
                : scope === 'project'
                  ? 'projectViewRequest'
                  : 'profileViewRequest',
            {
              sessionId: session.sessionId,
              operation: 'action',
              actionKey: message.actionKey,
              targetId: message.targetId,
              input: message.input,
              parameters: message.parameters
            }
          )
        } else if (message.type === 'invokeClientCommand') {
          response = 'clientCommandResult'
          const declared = session.manifest.clientCommands?.some((command) => command.key === message.commandKey)
          if (!declared) throw new Error(t('This profile operation is not available.'))
          if (scope === 'applications' && app.current) {
            if (message.commandKey === 'busy') {
              held = interactionHeld(message.payload)
              busy()
            } else await app.current.onCommand(message.commandKey!, message.payload, session.sessionId)
            send(response, { requestId: message.requestId, result: { success: true } })
            return
          }
          if (scope === 'organization' && organization.current) {
            result = await organization.current.onCommand(message.commandKey!, message.payload, session.sessionId)
            send(response, { requestId: message.requestId, result: result ?? { success: true } })
            return
          }
          if (library) {
            result = await library.command(message.commandKey!, message.payload)
            send(response, { requestId: message.requestId, result })
            return
          }
          if (scope === 'project') {
            const target = await invoke('projectViewCommand', {
              sessionId: session.sessionId,
              commandKey: message.commandKey!,
              payload: message.payload
            })
            if (disposed || !visible.current) return
            callbacks.current.onProjectNavigation?.(target)
            send(response, { requestId: message.requestId, result: { success: true } })
            return
          }
          // Acquire the interaction lock before yielding, so pointer leave cannot unmount a form.
          if (message.commandKey === 'assistant.profile.interaction') {
            held = interactionHeld(message.payload)
            busy()
            result = { success: true }
          } else if (message.commandKey === 'assistant.profile.close') {
            result = { success: !held && pending === 0 }
            send(response, { requestId: message.requestId, result })
            if (!held && pending === 0) callbacks.current.onClose()
            return
          } else {
            result = await invoke('profileViewRequest', {
              sessionId: session.sessionId,
              operation: 'command',
              commandKey: message.commandKey,
              payload: message.payload
            })
            if (message.commandKey === 'open_conversation') {
              if (disposed || !visible.current || !callbacks.current.onOpenConversation) return
              callbacks.current.onOpenConversation(parseOpenConversationAction(result))
              result = { success: true }
            }
            const url = navigationUrl(result)
            if (url && !disposed) {
              window.open(url, '_blank', 'noopener,noreferrer')
              result = { success: true, status: 'opened', external: true }
            }
          }
        } else throw new Error(t('This profile operation is not available.'))
        send(response, { requestId: message.requestId, [response === 'data' ? 'data' : 'result']: result })
      } catch (error) {
        send('error', {
          requestId: message.requestId,
          message:
            scope === 'applications' && error instanceof Error && 'status' in error && error.status === 409
              ? 'conflict'
              : error instanceof Error
                ? error.message
                : t('The operation failed. Please retry.')
        })
      } finally {
        requests.delete(message.requestId)
        if (blocking) {
          pending--
          if (!disposed) busy()
        }
      }
    }
    window.addEventListener('message', listener)
    const observer = new MutationObserver(() => {
      if (initialized) init()
    })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'lang'] })
    return () => {
      disposed = true
      pendingInit.current = null
      sync.current = null
      library?.dispose()
      clearTimeout(timer)
      observer.disconnect()
      window.removeEventListener('message', listener)
    }
  }, [session, viewKey, scope, query, content, project?.projectId])
  useEffect(() => {
    if (ready) {
      if (pendingInit.current) {
        if (!active) return
        pendingInit.current()
      }
      frame.current?.contentWindow?.postMessage(
        { channel: PROFILE_CHANNEL, protocolVersion: 1, instanceId: instanceId.current, type: 'viewActive', active },
        '*'
      )
      frame.current?.contentWindow?.postMessage(
        {
          channel: PROFILE_CHANNEL,
          protocolVersion: 1,
          instanceId: instanceId.current,
          type: 'visibility',
          visible: active
        },
        '*'
      )
    }
  }, [active, ready])
  return (
    <div className="relative flex h-full min-h-0 flex-col">
      {notice && (
        <p role="status" className="px-3 py-2 text-xs text-muted-foreground">
          {notice}
        </p>
      )}
      {error && (
        <div className="p-3">
          <ProfileError message={error} retry={() => setRetry((value) => value + 1)} />
        </div>
      )}
      {!session && !error && <ProfileLoading />}
      {session?.entryUrl ? (
        <>
          {!ready && !error && (
            <div className="absolute inset-0 bg-background">
              <ProfileLoading />
            </div>
          )}
          <iframe
            ref={frame}
            src={session.entryUrl}
            title={localizedText(session.manifest.title, locale)}
            sandbox="allow-scripts allow-forms allow-downloads"
            referrerPolicy="no-referrer"
            className="h-full min-h-0 w-full flex-1 border-0"
          />
        </>
      ) : (
        session && <SchemaProfileView session={session} active={active} />
      )}
    </div>
  )
}

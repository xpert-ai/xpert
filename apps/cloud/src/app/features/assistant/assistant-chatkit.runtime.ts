import { injectMcpAccess } from './mcp-access.runtime'
import { DOCUMENT } from '@angular/common'
import { injectDataSourceCreateCommand } from './data-source-create.runtime'
import { injectWorkspaceConnectorConnect } from './workspace-connector-connect.runtime'
import { HttpClient } from '@angular/common/http'
import { computed, effect, inject, isSignal, signal, Signal, untracked } from '@angular/core'
import { toObservable, toSignal } from '@angular/core/rxjs-interop'
import { TranslateService } from '@ngx-translate/core'
import {
  ChatKitControl,
  ChatKitEventHandlers,
  createChatKit,
  type CreateChatKitOptions
} from '@xpert-ai/chatkit-angular'
import type { ChatKitClientSecretResult, ChatKitMcpAppsOptions, ChatKitOptions } from '@xpert-ai/chatkit-types'
import { catchError, filter, firstValueFrom, map, of, scan, startWith, switchMap } from 'rxjs'
import { environment } from '@cloud/environments/environment'
import {
  AssistantBindingService,
  AssistantBindingSourceScope,
  AssistantCode,
  Store,
  type IResolvedAssistantBinding,
  getErrorMessage,
  resolveAbsoluteApiBaseUrl,
  ToastrService
} from '../../@core'
import { AppService } from '../../app.service'
import { ArtifactService } from '../../@core/services/artifact.service'
import { normalizeAssistantFrameUrl } from './assistant-chatkit-frame-url'
import { WorkspacePetPreference } from './workspace-pet-preference'
import { injectAssistantChatkitTheme } from './assistant-chatkit-theme'
import { XpertPublicationService } from '../../@core/services/xpert-publication.service'
import { AIPermissionsEnum } from '@xpert-ai/contracts'

export type AssistantRuntimeStatus = 'idle' | 'loading' | 'ready' | 'missing' | 'disabled' | 'error'

type AssistantLocale = 'en' | 'zh-Hans' | 'zh-Hant'
type ReactiveChatKitOption<T> = T | Signal<T>

// Bid intake supports source files up to 50 MiB. Keep the ChatKit client-side
// guard aligned with the server parser so a valid tender is not rejected before
// it can reach the autonomous workflow.
export const CHATKIT_ATTACHMENT_MAX_BYTES = 50 * 1024 * 1024

type AssistantRuntimeInput = {
  assistantCode: Signal<AssistantCode | null>
  requestContext?: Signal<Record<string, unknown> | null>
  displayMode?: ReactiveChatKitOption<CreateChatKitOptions['displayMode']>
  history?: CreateChatKitOptions['history']
  initialThread?: Signal<string | null>
  layout?: CreateChatKitOptions['layout']
  composer?: Signal<CreateChatKitOptions['composer'] | null>
  pet?: CreateChatKitOptions['pet']
  titleKey: string
  titleDefault: string
  onReady?: NonNullable<ChatKitEventHandlers['onReady']>
  onEffect?: NonNullable<ChatKitEventHandlers['onEffect']>
  onLog?: NonNullable<ChatKitEventHandlers['onLog']>
  onResponseStart?: NonNullable<ChatKitEventHandlers['onResponseStart']>
  onResponseEnd?: NonNullable<ChatKitEventHandlers['onResponseEnd']>
  onThreadChange?: NonNullable<ChatKitEventHandlers['onThreadChange']>
  onProjectChange?: NonNullable<ChatKitEventHandlers['onProjectChange']>
  onThreadLoadStart?: NonNullable<ChatKitEventHandlers['onThreadLoadStart']>
  onThreadLoadEnd?: NonNullable<ChatKitEventHandlers['onThreadLoadEnd']>
}

type AssistantBindingRuntimeInput = {
  assistantCode: Signal<AssistantCode | null>
}

type AssistantHostedRuntimeInput = {
  identity: Signal<string | null>
  assistantId: Signal<string | null>
  /** Retain the mounted session while the host resolves the next authorized Assistant. */
  loading?: Signal<boolean>
  group?: Signal<{ id: string } | null>
  /** Reactive Project scope; changing it recreates the hosted ChatKit binding. */
  projectId?: Signal<string | null>
  /** Server-authorized Workbench record used to mint a delegated external Assistant session. */
  delegatedConversation?: Signal<{
    conversationId: string
    requesterXpertId: string
  } | null>
  frameUrl: Signal<string | null>
  getClientSecret?: (currentClientSecret: string | null) => Promise<ChatKitClientSecretResult>
  requestContext?: Signal<Record<string, unknown> | null>
  displayMode?: ReactiveChatKitOption<CreateChatKitOptions['displayMode']>
  header?: ReactiveChatKitOption<CreateChatKitOptions['header']>
  history?: CreateChatKitOptions['history']
  initialThread?: Signal<string | null>
  layout?: CreateChatKitOptions['layout']
  composer?: Signal<CreateChatKitOptions['composer'] | null>
  pet?: CreateChatKitOptions['pet']
  taskSummary?: CreateChatKitOptions['taskSummary']
  /** Host-specific presentation policy; execution state and persisted history remain unchanged. */
  messagePresentation?: CreateChatKitOptions['messagePresentation']
  workbench?: ReactiveChatKitOption<CreateChatKitOptions['workbench']>
  startScreen?: Signal<CreateChatKitOptions['startScreen'] | null>
  title?: Signal<string | null>
  titleKey: string
  titleDefault: string
  onReady?: NonNullable<ChatKitEventHandlers['onReady']>
  onEffect?: NonNullable<ChatKitEventHandlers['onEffect']>
  onLog?: NonNullable<ChatKitEventHandlers['onLog']>
  onResponseStart?: NonNullable<ChatKitEventHandlers['onResponseStart']>
  onResponseEnd?: NonNullable<ChatKitEventHandlers['onResponseEnd']>
  onThreadChange?: NonNullable<ChatKitEventHandlers['onThreadChange']>
  onProjectChange?: NonNullable<ChatKitEventHandlers['onProjectChange']>
  onThreadLoadStart?: NonNullable<ChatKitEventHandlers['onThreadLoadStart']>
  onThreadLoadEnd?: NonNullable<ChatKitEventHandlers['onThreadLoadEnd']>
}

export function injectAssistantChatkitRuntime(input: AssistantRuntimeInput) {
  const bindingRuntime = injectAssistantBindingRuntimeState({
    assistantCode: input.assistantCode
  })
  const { config, hasSource, isConfigured, loading, refresh, status } = bindingRuntime
  const frameUrl = computed(() => sanitizeAssistantFrameUrl(environment.CHATKIT_FRAME_URL))

  const control = injectHostedAssistantChatkitControl({
    identity: computed(() => (status() === 'ready' ? input.assistantCode() : null)),
    assistantId: computed(() => config()?.assistantId ?? null),
    frameUrl,
    requestContext: input.requestContext,
    displayMode: input.displayMode,
    history: input.history,
    initialThread: input.initialThread,
    layout: input.layout,
    composer: input.composer,
    pet: input.pet,
    titleKey: input.titleKey,
    titleDefault: input.titleDefault,
    onReady: input.onReady,
    onEffect: input.onEffect,
    onLog: input.onLog,
    onResponseStart: input.onResponseStart,
    onResponseEnd: input.onResponseEnd,
    onThreadChange: input.onThreadChange,
    onProjectChange: input.onProjectChange,
    onThreadLoadStart: input.onThreadLoadStart,
    onThreadLoadEnd: input.onThreadLoadEnd
  })

  return {
    config,
    control,
    hasSource,
    isConfigured,
    loading,
    refresh,
    status
  }
}

export function injectAssistantBindingRuntimeState(input: AssistantBindingRuntimeInput) {
  const assistantBindingService = inject(AssistantBindingService)
  const translate = inject(TranslateService)
  const toastr = inject(ToastrService)
  const frameUrl = computed(() => sanitizeAssistantFrameUrl(environment.CHATKIT_FRAME_URL))

  const refreshNonce = signal(0)
  const requestState = toSignal(
    toObservable(
      computed(() => ({
        code: input.assistantCode(),
        refreshNonce: refreshNonce()
      }))
    ).pipe(
      switchMap(({ code }) => {
        if (!code) {
          return of({
            loading: false,
            config: null,
            error: null
          })
        }

        return assistantBindingService.getEffective(code).pipe(
          map((config) => ({
            loading: false,
            config,
            error: null
          })),
          startWith({
            loading: true,
            config: null,
            error: null
          }),
          catchError((error) => {
            toastr.error(
              getErrorMessage(error) ||
                translate.instant('XP.Assistant.LoadFailed', { Default: 'Failed to load assistant configuration.' })
            )
            return of({
              loading: false,
              config: null,
              error
            })
          })
        )
      })
    ),
    {
      initialValue: {
        loading: false,
        config: null,
        error: null
      }
    }
  )

  const config = computed(() => requestState().config)
  const loading = computed(() => requestState().loading)
  const hasSource = computed(() => hasAssistantBindingSource(config()))
  const hasCompleteConfiguration = computed(() => hasCompleteAssistantBinding(config(), frameUrl()))
  const isConfigured = computed(() => !!config() && !!hasSource() && config()?.enabled && hasCompleteConfiguration())
  const status = computed<AssistantRuntimeStatus>(() => {
    if (loading()) {
      return 'loading'
    }
    if (requestState().error) {
      return 'error'
    }
    if (!frameUrl()) {
      return 'error'
    }
    if (!hasSource()) {
      return 'missing'
    }
    if (!config()?.enabled) {
      return 'disabled'
    }
    if (!hasCompleteConfiguration()) {
      return 'missing'
    }
    return 'ready'
  })

  return {
    config,
    hasSource,
    isConfigured,
    loading,
    refresh: () => refreshNonce.update((value) => value + 1),
    status
  }
}

export function injectHostedAssistantChatkitControl(input: AssistantHostedRuntimeInput) {
  injectDataSourceCreateCommand()
  const document = inject(DOCUMENT)
  const translate = inject(TranslateService)
  const toastr = inject(ToastrService)
  const appService = inject(AppService)
  const store = inject(Store)
  const artifactService = inject(ArtifactService, { optional: true })
  const httpClient = inject(HttpClient, { optional: true })

  const authToken = toSignal(store.token$.pipe(startWith(store.token)), { initialValue: store.token })
  const authSessionScope = computed(() => resolveAuthSessionScope(authToken()))
  const organizationId = toSignal(store.selectOrganizationId(), { initialValue: store.organizationId ?? null })
  const currentUser = toSignal(store.user$, { initialValue: store.user })
  const petPreference = inject(WorkspacePetPreference).current
  const defaultPetVisible = typeof input.pet === 'boolean' ? input.pet : (input.pet?.enabled ?? true)
  const publicationRevision = toSignal(
    inject(XpertPublicationService).changes$.pipe(
      filter((change) => change.organizationId === organizationId() && change.assistantId === input.assistantId()),
      scan((revision) => revision + 1, 0)
    ),
    { initialValue: 0 }
  )
  const fixedApiUrl = buildAssistantApiUrl(environment.API_BASE_URL)
  const theme = injectAssistantChatkitTheme(
    document,
    computed(() => (appService.theme$().primary === 'dark' ? 'dark' : 'light'))
  )
  const locale = computed<AssistantLocale>(() => normalizeChatKitLocale(appService.lang() || translate.currentLang))
  const control = signal<ChatKitControl | null>(null)
  const activeRuntimeKey = signal<string | null>(null)
  let activeSecurityScope: string | null = null
  let sessionRevision = 0
  const runtimeKey = computed(() => {
    const identity = input.identity()
    const assistantId = input.assistantId()
    const frameUrl = input.frameUrl()
    if (!identity || !assistantId || !frameUrl) {
      return null
    }

    // Rotate the logical session on identity changes; the host can retain the iframe.
    return [
      identity,
      assistantId,
      input.group?.()?.id ?? '',
      input.delegatedConversation?.()?.conversationId ?? '',
      input.delegatedConversation?.()?.requesterXpertId ?? '',
      frameUrl,
      fixedApiUrl,
      authSessionScope(),
      organizationId() ?? ''
    ].join(':')
  })

  const connectWorkspaceConnector = injectWorkspaceConnectorConnect(input.assistantId, { requestKey: runtimeKey })
  const mcpAccess = injectMcpAccess(input.assistantId, runtimeKey, connectWorkspaceConnector, async (threadId) => {
    // Reopening the current thread hydrates the server-rendered card without resetting the conversation.
    const current = threadId ?? input.initialThread?.()
    if (current) await control()?.setThreadId(current)
  })

  effect(() => {
    // Resend options to refresh published metadata in place, keeping the conversation and composer mounted.
    publicationRevision()
    const key = runtimeKey()
    const assistantId = input.assistantId()
    const frameUrl = input.frameUrl()
    const currentTheme = theme()
    const currentLocale = locale()
    const currentAuthScope = authSessionScope()
    const currentOrganizationId = organizationId()
    // A route-level thread change is applied through ChatKitControl.setThreadId by the host.
    // Keep initialThread non-reactive here so switching conversations does not rebuild all ChatKit options.
    const initialThread = untracked(() => input.initialThread?.() ?? null)
    const requestContext = input.requestContext?.() ?? null
    const projectId = input.projectId?.() ?? null
    const delegatedConversation = input.delegatedConversation?.() ?? null
    const group = input.group?.() ?? undefined
    const composer = input.composer?.() ?? null
    const workbench = readReactiveChatKitOption(input.workbench)
    const user = currentUser()
    const canConfigureResources =
      user?.role?.rolePermissions?.some((item) => item.enabled && item.permission === AIPermissionsEnum.XPERT_EDIT) ??
      false
    const managed = !canConfigureResources
    const startScreen = input.startScreen?.() ?? undefined
    const title = input.title?.()?.trim() || translate.instant(input.titleKey, { Default: input.titleDefault })
    const displayMode = readReactiveChatKitOption(input.displayMode)
    const preference = displayMode === 'pet' ? petPreference() : null
    const pet = preference
      ? { ...(typeof input.pet === 'object' ? input.pet : {}), enabled: preference.visible() ?? defaultPetVisible }
      : input.pet
    const header = readReactiveChatKitOption(input.header)
    const currentControl = untracked(() => control())
    const currentRuntimeKey = untracked(() => activeRuntimeKey())
    const securityScope = JSON.stringify([frameUrl, fixedApiUrl, currentAuthScope, currentOrganizationId])
    const mcpApps = resolveAssistantMcpAppsOptions(
      environment.MCP_APP_SANDBOX_PROXY_URL,
      environment.MCP_APP_SANDBOX_ALLOWED_DOMAINS
    )

    if (input.loading?.()) {
      // A pending navigation may keep the frame only within the same authenticated scope.
      if (securityScope !== activeSecurityScope) {
        activeRuntimeKey.set(null)
        control.set(null)
      }
      return
    }

    if (!key || !assistantId || !frameUrl) {
      if (currentRuntimeKey !== null) activeRuntimeKey.set(null)
      if (currentControl !== null) control.set(null)
      return
    }

    const newSession = !currentControl || currentRuntimeKey !== key
    if (newSession) sessionRevision++
    const revision = sessionRevision
    const forward =
      <Args extends unknown[]>(handler?: (...args: Args) => void) =>
      (...args: Args) => {
        if (!input.loading?.() && revision === sessionRevision && runtimeKey() === key) handler?.(...args)
      }
    const options = {
      frameUrl,
      // Opaque local revision: never serialize the runtime key, which contains login credentials.
      sessionKey: `hosted-session-${revision}`,
      group,
      api: {
        apiUrl: fixedApiUrl,
        xpertId: assistantId,
        ...(projectId ? { projectId } : {}),
        getClientSecret: async (currentClientSecret) =>
          input.getClientSecret
            ? input.getClientSecret(currentClientSecret)
            : group
              ? createGroupChatkitSession(httpClient, fixedApiUrl, group.id, currentOrganizationId)
              : createAssistantChatkitSession(
                  httpClient,
                  fixedApiUrl,
                  assistantId,
                  projectId,
                  delegatedConversation,
                  revision === sessionRevision ? (untracked(() => authToken()) ?? '') : '',
                  currentOrganizationId
                )
      },
      locale: currentLocale,
      theme: currentTheme,
      displayMode,
      layout: input.layout,
      pet,
      taskSummary: input.taskSummary,
      messagePresentation: group
        ? { ...input.messagePresentation, mode: 'bubbles' as const }
        : input.messagePresentation,
      workbench: workbench ? { ...workbench, ...(user?.id ? { preferencesKey: user.id } : {}) } : workbench,
      ...(mcpApps ? { mcpApps } : {}),
      toolOutputAttachments: {
        onRequestPreview: async ({ attachment }) => {
          if (!artifactService) {
            throw new Error('Artifact previews are unavailable in this host')
          }
          const link = await firstValueFrom(
            artifactService.createSignedVersionPreviewLink(attachment.artifactId, attachment.artifactVersionId)
          )
          const version = link.version
          if (link.artifactId !== attachment.artifactId || version?.id !== attachment.artifactVersionId) {
            throw new Error('The Artifact preview did not resolve the requested immutable version')
          }
          if (version.sha256 && version.sha256 !== attachment.sha256) {
            throw new Error('The Artifact preview checksum does not match the tool output')
          }
          return {
            previewUrl: link.publicUrl,
            ...(link.expiresAt ? { expiresAt: toIsoDate(link.expiresAt) } : {})
          }
        }
      },
      messageNavigation: {
        enabled: true
      },
      initialThread,
      header: {
        ...header,
        title: {
          ...header?.title,
          text: title
        }
      },
      history: input.history,
      startScreen,
      composer: {
        ...composer,
        ...(managed ? { models: [] } : {}),
        resources: !canConfigureResources
          ? { enabled: false }
          : { enabled: true, onConnect: connectWorkspaceConnector, ...composer?.resources },
        connectors: !canConfigureResources ? { enabled: false } : { enabled: true, ...composer?.connectors },
        attachments: {
          enabled: true,
          maxCount: 5,
          maxSize: CHATKIT_ATTACHMENT_MAX_BYTES,
          ...composer?.attachments
        },
        tools: composer?.tools ?? []
      },
      request: {
        context: managed ? (projectId ? { projectId } : {}) : (requestContext ?? {})
      },
      ...(preference && {
        onPetLauncherVisibilityChange: forward(({ visible }: { visible: boolean }) => {
          if (preference === petPreference() && readReactiveChatKitOption(input.displayMode) === 'pet') {
            preference.setVisible(visible)
          }
        })
      }),
      // Server widget actions own setup and task resumption. Only login needs a browser gesture.
      widgets: {
        onAction: async (action, item) => {
          if (
            !group &&
            !delegatedConversation &&
            !input.loading?.() &&
            revision === sessionRevision &&
            runtimeKey() === key
          )
            await mcpAccess.onAction(action, item)
        }
      },
      onReady: forward(input.onReady),
      onEffect: forward(input.onEffect),
      onLog: forward(input.onLog),
      onResponseStart: forward(input.onResponseStart),
      onResponseEnd: forward(input.onResponseEnd),
      onThreadChange: forward((event: { threadId: string | null }) => {
        mcpAccess.threadChanged(event.threadId)
        input.onThreadChange?.(event)
      }),
      onProjectChange: forward(input.onProjectChange),
      onThreadLoadStart: forward(input.onThreadLoadStart),
      onThreadLoadEnd: forward(input.onThreadLoadEnd),
      onError: forward((event: { error?: { message?: string } }) => {
        toastr.error(event?.error?.message || translate.instant('XP.KEY_WORDS.Error', { Default: 'Error' }))
      })
    } satisfies CreateChatKitOptions & { group?: { id: string } }

    if (newSession) {
      control.set(createChatKit(options))
      activeRuntimeKey.set(key)
      activeSecurityScope = securityScope
      return
    }

    currentControl.setOptions(options)
  })

  return control
}

function readReactiveChatKitOption<T>(option: ReactiveChatKitOption<T> | undefined): T | undefined {
  return isSignal(option) ? option() : option
}

function toIsoDate(value: string | Date) {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

export function sanitizeAssistantFrameUrl(frameUrl?: string | null) {
  const normalized = frameUrl?.trim()
  if (!normalized || normalized.startsWith('DOCKER_')) {
    return null
  }

  return normalizeAssistantFrameUrl(normalized)
}

export function resolveAssistantMcpAppsOptions(
  sandboxProxyUrl?: string | null,
  allowedDomains?: string | null
): ChatKitMcpAppsOptions | null {
  const normalizedUrl = sandboxProxyUrl?.trim()
  if (!normalizedUrl || normalizedUrl.startsWith('DOCKER_')) {
    return null
  }

  const domains = (allowedDomains ?? '')
    .split(',')
    .map((domain) => domain.trim().toLowerCase())
    .filter((domain, index, values) => !!domain && !domain.startsWith('DOCKER_') && values.indexOf(domain) === index)

  return {
    sandboxProxyUrl: normalizedUrl,
    ...(domains.length ? { allowedDomains: domains } : {})
  }
}

export function hasAssistantBindingSource(config?: IResolvedAssistantBinding | null) {
  return !!config?.sourceScope && config.sourceScope !== AssistantBindingSourceScope.NONE
}

export function hasCompleteAssistantBinding(config?: IResolvedAssistantBinding | null, frameUrl?: string | null) {
  return !!(config?.assistantId && normalizeAssistantFrameUrl(frameUrl))
}

function normalizeChatKitLocale(locale?: string | null): AssistantLocale {
  switch (locale) {
    case 'zh':
    case 'zh-CN':
    case 'zh-Hans':
      return 'zh-Hans'
    case 'zh-HK':
    case 'zh-TW':
    case 'zh-Hant':
      return 'zh-Hant'
    case 'en-US':
    case 'en':
    default:
      return 'en'
  }
}

function buildAssistantApiUrl(baseUrl?: string | null) {
  return `${resolveAbsoluteApiBaseUrl(baseUrl)}/api/ai`
}

type AssistantChatkitSessionResponse = {
  client_secret: string
}

async function createGroupChatkitSession(
  httpClient: HttpClient | null,
  apiUrl: string,
  groupId: string,
  organizationId?: string | null
): Promise<ChatKitClientSecretResult> {
  if (!httpClient) throw new Error('Group sessions require the platform HTTP client.')
  const session = await firstValueFrom(
    httpClient.post<AssistantChatkitSessionResponse>(`${apiUrl}/v1/chatkit/sessions`, {
      scope: { kind: 'conversation', conversationId: groupId }
    })
  )
  const secret = session.client_secret?.trim()
  if (!secret) throw new Error('Missing secret in group session response.')
  return buildAssistantClientSecret(secret, organizationId)
}

async function createAssistantChatkitSession(
  httpClient: HttpClient | null,
  apiUrl: string,
  assistantId: string,
  projectId: string | null,
  delegatedConversation: { conversationId: string; requesterXpertId: string } | null,
  fallbackSecret: string,
  organizationId?: string | null
): Promise<ChatKitClientSecretResult> {
  // HttpClient keeps the platform login session fresh. The returned short-lived
  // token is what direct iframe requests can safely refresh after a 401.
  if (httpClient) {
    const session = await firstValueFrom(
      httpClient.post<AssistantChatkitSessionResponse>(`${apiUrl}/v1/chatkit/sessions`, {
        assistant: { id: assistantId },
        ...(projectId ? { project: { id: projectId } } : {}),
        ...(delegatedConversation
          ? {
              conversation: {
                id: delegatedConversation.conversationId,
                requesterXpertId: delegatedConversation.requesterXpertId
              }
            }
          : {})
      })
    )
    const secret = session.client_secret?.trim()
    if (!secret) {
      throw new Error('Missing client_secret in ChatKit session response.')
    }
    return buildAssistantClientSecret(secret, organizationId)
  }

  return buildAssistantClientSecret(fallbackSecret, organizationId)
}

function buildAssistantClientSecret(secret: string, organizationId?: string | null): ChatKitClientSecretResult {
  if (!organizationId) {
    return secret
  }

  return {
    secret,
    organizationId
  }
}

interface JwtIdentityPayload {
  id?: unknown
  sub?: unknown
  tenantId?: unknown
  thirdPartyId?: unknown
}

function isJwtIdentityPayload(value: unknown): value is JwtIdentityPayload {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readNonEmptyClaim(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function decodeBase64UrlUtf8(segment: string): string | null {
  if (!segment || !/^[A-Za-z0-9_-]+$/.test(segment)) {
    return null
  }
  const base64 = segment.replace(/-/g, '+').replace(/_/g, '/')
  const remainder = base64.length % 4
  if (remainder === 1) {
    return null
  }
  const padded = remainder === 0 ? base64 : base64 + '='.repeat(4 - remainder)
  if (typeof atob !== 'function') {
    return null
  }
  try {
    const binary = atob(padded)
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
    return typeof TextDecoder !== 'undefined' ? new TextDecoder().decode(bytes) : binary
  } catch {
    return null
  }
}

/**
 * Derive a stable session-isolation key for the current login token so
 * same-account JWT refreshes keep the hosted ChatKit session mounted while
 * account, tenant, logout, or opaque-token changes still rotate it.
 */
export function resolveAuthSessionScope(token?: string | null): string {
  const normalized = token?.trim() ?? ''
  if (!normalized) {
    return ''
  }

  const parts = normalized.split('.')
  if (parts.length === 3) {
    const decoded = decodeBase64UrlUtf8(parts[1])
    if (decoded) {
      try {
        const payload: unknown = JSON.parse(decoded)
        if (isJwtIdentityPayload(payload)) {
          const userId = readNonEmptyClaim(payload.id) || readNonEmptyClaim(payload.sub)
          if (userId) {
            const tenantId = readNonEmptyClaim(payload.tenantId)
            const thirdPartyId = readNonEmptyClaim(payload.thirdPartyId)
            return `jwt:${JSON.stringify([tenantId, userId, thirdPartyId])}`
          }
        }
      } catch {
        // Fail closed to raw token scoping when the payload is not valid JSON.
      }
    }
  }

  return `raw:${normalized}`
}

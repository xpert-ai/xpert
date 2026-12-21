import { useLastNavigation } from './useLastNavigation'
import { useProjectNavigation } from './projects/useProjectNavigation'
import { ProjectWorkspace } from './projects/ProjectWorkspace'
import type { OpenConversationAction } from '@xpert-ai/contracts'
import { NotificationProvider } from './notifications/NotificationProvider'
import type { AgentDockTarget } from './types'
import { CreateGroupDialog } from './groups/CreateGroupDialog'
import { VoiceProvider } from './voice/VoiceProvider'
import type { ConversationNotice, DesktopLastSession } from './assistant-list-types'
import { t, useLocale, setLocale, localizeValidation, clearValidation } from './i18n'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@xpert-ai/shadcn-ui'
import { Bot as BotIcon } from '@/icons/hugeicons'
import type { DesktopWorkbenchTarget, WorkbenchNavigation, WorkbenchRuntimeScope } from './workbench-entry'
import { PersonalEventInbox } from './profile/PersonalEventInbox'
import { ChatPanel } from './ChatPanel'
import { ConnectionSettings } from './ConnectionSettings'
import { Login } from './Login'
import { ComputerPermissions } from './computer-use/ComputerPermissions'
import { FirstRunLanguage } from './FirstRunLanguage'
import { Sidebar, type NavigationTab } from './Sidebar'
import { useGroupList } from './groups/useGroupList'
import type { DiscoveryWorkspace } from './catalog-types'
import { createCatalogCache } from './catalog/catalog-cache'
import { CatalogDialog } from './CatalogDialog'
import { HostError, invoke } from './host'
import type { AppState, Bot, ConnectionConfig } from './types'
import { applyDesktopTheme } from './theme'
import { defaultAppearance } from './appearance-types'
import { AssistantPreviewScope } from './profile/PreviewScope'
import type { SettingsSection } from './settings/sections'
import { BosiOnboarding } from './bosi/BosiOnboarding'
import { useBosiEntry } from './bosi/useBosiEntry'
import { notifyEmbeddedAppActivation, subscribeAppActivation } from './app-activation'

import { emptyHistory, updatePosition, visit, type ChatPosition, type WindowHistory } from './window-history'

export function App({ onLaunchReady }: { onLaunchReady?: (failed: boolean) => void }) {
  useEffect(() => subscribeAppActivation(() => notifyEmbeddedAppActivation()), [])
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null)
  const [inboxScope, setInboxScope] = useState<string | null>(null)
  const inboxOpener = useRef<HTMLElement | null>(null)
  const [createGroup, setCreateGroup] = useState(false)
  const [navigationTab, setNavigationTab] = useState<NavigationTab>('experts')
  const [groupRevision, setGroupRevision] = useState(0)
  const [state, setState] = useState<AppState | null>(null)
  const profile = state?.profile
  const user = profile?.user
  const binding = JSON.stringify([state?.config.apiUrl, user?.tenantId, user?.id, profile?.organizationId])
  const groupList = useGroupList(profile?.organizationId ? binding : '', groupRevision, selectedGroup)
  const projectNavigation = useProjectNavigation(binding, state?.profile?.organizationId ?? null)
  const { leaveGuard } = projectNavigation
  const [fatal, setFatal] = useState('')
  const [bots, setBots] = useState<Bot[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const selectedRef = useRef<string | null>(null)
  const navigationVersion = useRef(0)
  const restorePending = useRef(true)
  const [navigationReady, setNavigationReady] = useState(false)
  const [initialVoice, setInitialVoice] = useState<DesktopLastSession['conversation'] | null>(null)
  const [initialThread, setInitialThread] = useState<string | null>(null)
  const [notice, setNotice] = useState<ConversationNotice>()
  const [selectionVersion, setSelectionVersion] = useState(0)
  const selectionRef = useRef(selectionVersion)
  selectionRef.current = selectionVersion
  const [onboardingDismissed, setOnboardingDismissed] = useState(false)
  const [bosiVisit, setBosiVisit] = useState(0)
  const [initialWorkbench, setInitialWorkbench] = useState<DesktopWorkbenchTarget | null>(null)
  const [entryBot, setEntryBot] = useState<Bot | null>(null)
  const entryBotRef = useRef(entryBot)
  entryBotRef.current = entryBot
  const runtimeScope = useRef<WorkbenchRuntimeScope | null>(null)
  const [history, setHistory] = useState(emptyHistory)
  const historyRef = useRef(history)
  const writeHistory = (next: WindowHistory) => {
    historyRef.current = next
    setHistory(next)
  }
  const currentPosition = () => historyRef.current.entries[historyRef.current.index]
  const inGroup = () => {
    const position = currentPosition()
    return position && 'groupId' in position
  }
  const [authority, setAuthority] = useState<DesktopWorkbenchTarget>()
  const showExperts = () => {
    setSelectedGroup(null)
    setNavigationTab('experts')
  }
  const selectBot = async (id: string, threadId: string | null = null, destinationWorkspace = workspaceId) => {
    if (!(await projectNavigation.leave())) return false
    writeHistory(visit(historyRef.current, { botId: id, threadId, workspaceId: destinationWorkspace }))
    if (workspaceId !== destinationWorkspace) setWorkspaceId(destinationWorkspace)
    setAuthority(undefined)
    setEntryBot(null)
    setInitialWorkbench(null)
    setInboxScope(null)
    navigationVersion.current++
    selectedRef.current = id
    setOnboardingDismissed(true)
    showExperts()
    setSelected(id)
    setInitialVoice(null)
    setInitialThread(threadId)
    setSelectionVersion((value) => value + 1)
    setNotice(undefined)
    rememberSession({ botId: id, threadId })
    return true
  }
  const showGroup = (id: string, reveal: boolean, keepTab = false) => {
    if (!keepTab) setNavigationTab('groups')
    if (reveal) setGroupRevision((value) => value + 1)
    setAuthority(undefined)
    setEntryBot(null)
    selectedRef.current = null
    setSelectedGroup(id)
    setInitialWorkbench(null)
  }
  const selectGroup = async (id: string, reveal = false) => {
    if (!(await projectNavigation.leave())) return false
    writeHistory(visit(historyRef.current, { groupId: id }))
    setInboxScope(null)
    navigationVersion.current++
    showGroup(id, reveal)
    return true
  }
  const onConversationRead = useCallback((botId: string, threadId: string | null) => {
    setNotice((value) => ({ botId, threadId, revision: (value?.revision ?? 0) + 1 }))
  }, [])
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [settings, setSettings] = useState(false)
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('general')
  const settingsOpener = useRef<HTMLElement | null>(null)
  const openSettings = useCallback((section: SettingsSection = 'general') => {
    settingsOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setSettingsSection(section)
    setCatalog(false)
    setSettings(true)
  }, [])
  const [catalog, setCatalog] = useState(false)
  const [linkedTemplate, setLinkedTemplate] = useState<string | null>(null)
  const [dark, setDark] = useState(false)
  const [preview, setPreview] = useState<Pick<ConnectionConfig, 'theme' | 'appearance' | 'locale'> | null>(null)
  const signOut = useCallback(async () => {
    if (leaveGuard.current && !(await leaveGuard.current()) && !window.confirm(t('Discard unsaved changes?'))) return
    try {
      const next = await invoke('logout')
      setPreview(null)
      setSettings(false)
      setState(next)
    } catch (error) {
      setError(error instanceof Error ? error.message : t('The operation failed. Please retry.'))
    }
  }, [leaveGuard])
  const menuReady = state !== null && !state.needsLanguageSelection && !state.needsComputerSetup
  useEffect(() => {
    if (!menuReady) return
    return window.xpertDesktop?.onMenuAction?.((action) => {
      if (action === 'settings') openSettings()
      else if (action === 'sign-out') void signOut()
    })
  }, [menuReady, openSettings, signOut])
  const locale = useLocale()
  const savedLocale = useRef<ConnectionConfig['locale'] | undefined>(undefined)
  useEffect(() => {
    const selectedLocale = preview?.locale ?? state?.config.locale
    if (selectedLocale) setLocale(selectedLocale)
  }, [preview?.locale, state?.config.locale])
  const launchFailed = Boolean(fatal)
  useEffect(() => {
    if (state || launchFailed) onLaunchReady?.(launchFailed)
  }, [state, launchFailed, onLaunchReady])
  const theme = preview?.theme ?? state?.config.theme
  const appearance = preview?.appearance ?? state?.config.appearance
  const request = useRef(0)
  const loadingBots = useRef<number | null>(null)
  const nextStartupPage = useRef<Promise<{ bots: Bot[]; next: string | null }> | null>(null)
  const bosiEntry = useBosiEntry(binding, !!state?.profile?.organizationId)
  const openBosi = async () => {
    if (!(await projectNavigation.leave())) return
    navigationVersion.current++
    selectedRef.current = null
    setSelected(null)
    showExperts()
    setEntryBot(null)
    setInitialWorkbench(null)
    setInitialThread(null)
    setInitialVoice(null)
    setNotice(undefined)
    setInboxScope(null)
    setWorkspaceId('')
    setCatalog(false)
    setSettings(false)
    setOnboardingDismissed(false)
    setBosiVisit((value) => value + 1)
  }

  const catalogCache = useMemo(
    () =>
      createCatalogCache(
        (kind) => invoke('listCatalog', kind),
        undefined,
        (offset) => invoke('expertCatalogPage', { offset })
      ),
    [binding, locale]
  )

  useEffect(() => {
    let active = true
    const read = () =>
      void window.xpertDesktop?.templateLinks?.read().then((link) => {
        if (active && link && state?.profile?.organizationId) {
          setLinkedTemplate(link.id)
          setCatalog(true)
        }
      })
    read()
    const unsubscribe = window.xpertDesktop?.templateLinks?.onChange(read)
    return () => {
      active = false
      unsubscribe?.()
    }
  }, [binding])

  const [workspaceId, setWorkspaceId] = useState('')
  const workspaceRef = useRef(workspaceId)
  workspaceRef.current = workspaceId
  const [workspaceOptions, setWorkspaceOptions] = useState<DiscoveryWorkspace[]>([])
  const [workspacesLoading, setWorkspacesLoading] = useState(true)
  const [workspaceError, setWorkspaceError] = useState('')
  const [workspaceRevision, setWorkspaceRevision] = useState(0)
  const organizationId = state?.profile?.organizationId
  useEffect(() => {
    workspaceRef.current = state?.navigation?.workspaceId ?? ''
    setWorkspaceId(workspaceRef.current)
    setWorkspaceOptions([])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [binding])
  useEffect(() => {
    let active = true
    setWorkspaceError('')
    setWorkspacesLoading(!!organizationId)
    if (organizationId)
      void invoke('discoveryWorkspaces')
        .then((options) => {
          if (!active) return
          setWorkspaceOptions(options)
          setWorkspaceId((current) => (options.some((item) => item.id === current) ? current : ''))
        })
        .catch((reason: Error) => {
          if (active) setWorkspaceError(reason.message)
        })
        .finally(() => {
          if (active) setWorkspacesLoading(false)
        })
    return () => {
      active = false
    }
  }, [binding, organizationId, workspaceRevision])
  const workspace = workspaceOptions.find((option) => option.id === workspaceId)

  useEffect(() => {
    setInboxScope(null)
  }, [binding])
  const bindingRef = useRef(binding)
  bindingRef.current = binding
  const rememberSession = useCallback(
    (session: DesktopLastSession) => {
      if (bindingRef.current !== binding || selectedRef.current !== session.botId) return
      void invoke('rememberSession', { scope: binding, session }).catch((error) => {
        if (bindingRef.current === binding)
          setError(error instanceof Error ? error.message : t('The operation failed. Please retry.'))
      })
    },
    [binding]
  )

  const dockNavigate = useRef<(target: AgentDockTarget, fromIsland?: boolean) => void>(() => {})
  dockNavigate.current = async (target, fromIsland) => {
    if (fromIsland && !bots.some((item) => item.id === target.id)) return
    if (target.kind === 'group') {
      if (!(await selectGroup(target.id, true))) return
    } else if (
      entryBot ||
      selectedGroup ||
      selected !== target.id ||
      (target.threadId && (notice?.threadId ?? initialThread) !== target.threadId)
    ) {
      if (!(await selectBot(target.id, target.threadId, ''))) return
    } else if (!(await projectNavigation.leave())) return
    setInboxScope(null)
    setSettings(false)
    setCreateGroup(false)
    setCatalog(false)
    if (target.kind === 'assistant') {
      setWorkspaceId('')
      setNavigationTab('experts')
    }
    setOnboardingDismissed(true)
  }
  useEffect(() => {
    if (!navigationReady || !organizationId) return
    return window.xpertDesktop?.onIslandReview?.(({ botId, threadId }) =>
      dockNavigate.current({ kind: 'assistant', id: botId, threadId }, true)
    )
  }, [binding, navigationReady, organizationId])
  useEffect(() => {
    if (!navigationReady || !organizationId) return
    return window.xpertDesktop?.onDockNavigate?.(binding, (target) => dockNavigate.current(target))
  }, [binding, navigationReady, organizationId])
  const initialize = useCallback(async () => {
    setFatal('')
    try {
      setState(await invoke('state'))
    } catch (error) {
      setFatal(error instanceof Error ? error.message : t('Could not load Bosi.'))
    }
  }, [])
  useEffect(() => window.xpertDesktop?.onNewGroup?.(() => setCreateGroup(true)), [])
  useEffect(() => {
    void initialize()
  }, [initialize])
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const update = () => {
      const value = theme === 'dark' || (theme !== 'light' && media.matches)
      document.documentElement.classList.toggle('dark', value)
      applyDesktopTheme(appearance ?? defaultAppearance(), value)
      setDark(value)
    }
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [theme, appearance])

  const loadBots = useCallback(
    async ({ background = false, startup = false }: { background?: boolean; startup?: boolean } = {}) => {
      if (background && loadingBots.current === request.current) return
      const current = ++request.current
      if (!startup) nextStartupPage.current = null
      const navigation = navigationVersion.current
      loadingBots.current = current
      if (!background) {
        setPending(true)
        setError('')
      }
      try {
        let cursor: string | undefined
        do {
          const fetchPage = startup ? invoke('listBotPage', cursor) : null
          if (fetchPage) nextStartupPage.current = fetchPage
          const page = fetchPage ? await fetchPage : null
          const items = page ? page.bots : await invoke('listBots')
          if (current !== request.current) return
          setBots(items)
          setError('')
          // Absence from a partial page does not mean the saved assistant is inaccessible.
          if (restorePending.current && !page?.awaitingSavedBot) {
            const restored = navigation === navigationVersion.current ? await invoke('restoreSession') : null
            if (current !== request.current) return
            restorePending.current = false
            setNavigationReady(true)
            if (
              navigation === navigationVersion.current &&
              !inGroup() &&
              restored &&
              items.some((item) => item.id === restored.botId)
            ) {
              writeHistory(visit(historyRef.current, { ...restored, workspaceId: workspaceRef.current }))
              selectedRef.current = restored.botId
              setSelected(restored.botId)
              setInitialThread(restored.threadId)
              setInitialVoice(restored.conversation ?? null)
              setOnboardingDismissed(true)
              setSelectionVersion((value) => value + 1)
            }
          }
          const missingBot = !items.some((item) => item.id === selectedRef.current)
          if (!page?.next && !inGroup() && !entryBotRef.current && missingBot) {
            selectedRef.current = items[0]?.id ?? null
            if (selectedRef.current)
              writeHistory(
                visit(historyRef.current, {
                  botId: selectedRef.current,
                  threadId: null,
                  workspaceId: workspaceRef.current
                })
              )
            setSelected(selectedRef.current)
            setInitialThread(null)
            setInitialVoice(null)
          }
          if (!page?.next) return items
          cursor = page.next
        } while (true)
      } catch (error) {
        if (current !== request.current) return
        if (!background) setError(error instanceof Error ? error.message : t('Could not load Bots.'))
        if (error instanceof HostError && error.status === 401) {
          setState(await invoke('logout'))
        }
      } finally {
        if (loadingBots.current === current) loadingBots.current = null
        if (current === request.current) {
          nextStartupPage.current = null
          setPending(false)
        }
      }
    },
    []
  )
  useEffect(() => {
    request.current++
    navigationVersion.current++
    restorePending.current = true
    writeHistory(emptyHistory)
    setAuthority(undefined)
    selectedRef.current = null
    setNavigationReady(false)
    setBots([])
    setSelectedGroup(null)
    setNavigationTab(state?.navigation?.tab ?? 'experts')
    setCreateGroup(false)
    setOnboardingDismissed(false)
    setSelected(null)
    setInitialWorkbench(null)
    setEntryBot(null)
    setInitialThread(null)
    setInitialVoice(null)
    setNotice(undefined)
    setCatalog(false)
    setError('')
    if (state?.profile?.organizationId) void loadBots({ startup: true })
    return () => {
      nextStartupPage.current = null
      request.current++
      selectedRef.current = null
    }
    // Binding scopes Bot selection to its server, tenant, user and organization.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [binding, loadBots])
  useEffect(() => {
    const changed = savedLocale.current !== undefined && savedLocale.current !== state?.config.locale
    savedLocale.current = state?.config.locale
    if (changed && state?.profile?.organizationId) void loadBots()
    // Refresh localized metadata without clearing the selected Bot or its conversation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state?.config.locale])
  useEffect(() => {
    if (!onboardingDismissed || !state?.profile?.organizationId) return
    let refreshedAt = 0
    const refresh = () => {
      if (document.visibilityState !== 'visible' || Date.now() - refreshedAt < 1000) return
      refreshedAt = Date.now()
      void loadBots({ background: true })
    }
    return subscribeAppActivation(refresh)
  }, [binding, onboardingDismissed, state?.profile?.organizationId, loadBots])

  const lastNavigation = useLastNavigation({
    binding,
    saved: state?.navigation,
    version: navigationVersion,
    groupList,
    groupId: selectedGroup,
    restoreGroup: (id) => {
      writeHistory(visit(historyRef.current, { groupId: id }))
      showGroup(id, true, true)
    },
    projectNavigation,
    tab: navigationTab,
    workspaceId,
    onError: setError
  })

  if (!state && !fatal)
    return (
      <div role="status" className="flex h-full items-center justify-center text-sm text-muted-foreground">
        {t('Opening Bosi…')}
      </div>
    )
  if (!state)
    return (
      <div className="flex h-full items-center justify-center gap-3 text-sm text-muted-foreground">
        <div role="alert" className="space-y-4 text-center">
          <p>{fatal}</p>
          <div className="flex justify-center gap-3">
            <Button onClick={() => void initialize()}>{t('Reconnect')}</Button>
            <Button
              variant="outline"
              onClick={async () => {
                setState(await invoke('logout'))
                openSettings('connection')
              }}
            >
              {t('Sign in again or change connection')}
            </Button>
          </div>
        </div>
      </div>
    )
  if (state.needsLanguageSelection) return <FirstRunLanguage onConfirm={setState} />
  if (state.needsComputerSetup) return <ComputerPermissions onFinish={setState} />
  const bot = entryBot ?? bots.find((item) => item.id === selected)
  const visibleBots = workspace ? bots.filter((item) => item.workspaceId === workspace.id) : bots
  const inboxVisible = inboxScope === binding
  const chatVisible = true
  const showOnboarding =
    !workspace && !selectedGroup && !onboardingDismissed && navigationReady && !!state.profile?.organizationId
  const botWorkspace = (id: string, items = bots) =>
    workspace && items.find((item) => item.id === id)?.workspaceId !== workspace.id ? '' : workspaceId
  const openConversation = (action: OpenConversationAction) => {
    if (groupList.items.some((group) => group.purpose === 'group' && group.id === action.conversationId))
      return selectGroup(action.conversationId, true)
    const target = bots.find((bot) => (bot.assistantId || bot.id) === action.assistantId)
    if (!target || !action.threadId) throw new Error(t('Unavailable'))
    return selectBot(target.id, action.threadId, botWorkspace(target.id))
  }
  const positionFor = (session: DesktopLastSession): ChatPosition => ({
    ...session,
    workspaceId,
    entryBot: entryBot ?? undefined,
    authority: authority ?? (initialWorkbench?.source ? initialWorkbench : undefined)
  })
  const currentChatPosition = (session: DesktopLastSession) => {
    const current = currentPosition()
    return bindingRef.current === binding &&
      selectionRef.current === selectionVersion &&
      current &&
      'botId' in current &&
      current.botId === session.botId
      ? current
      : undefined
  }
  const trackSession = (session: DesktopLastSession) => {
    const current = currentChatPosition(session)
    if (!current) return
    if (current.threadId !== session.threadId) {
      const next = positionFor(session)
      // The first thread ID assigned to an empty composer identifies the existing page.
      writeHistory(
        current.threadId ? visit(historyRef.current, next) : updatePosition(historyRef.current, { ...current, ...next })
      )
    }
    if (!entryBot) rememberSession(session)
  }
  const historyIndex = (offset: -1 | 1) => {
    const stack = historyRef.current
    for (let index = stack.index + offset; index >= 0 && index < stack.entries.length; index += offset) {
      const position = stack.entries[index]
      if ('groupId' in position || position.entryBot || bots.some((item) => item.id === position.botId)) return index
    }
    return -1
  }
  const navigateHistory = (offset: -1 | 1) => {
    const stack = historyRef.current
    const index = historyIndex(offset)
    if (index < 0) return
    const position = stack.entries[index]
    const revision = ++navigationVersion.current
    writeHistory({ entries: stack.entries, index })
    setOnboardingDismissed(true)
    setInboxScope(null)
    setNotice(undefined)
    setSelectionVersion((value) => value + 1)
    if ('groupId' in position) return showGroup(position.groupId, true)
    setWorkspaceId(position.workspaceId)
    selectedRef.current = position.botId
    showExperts()
    setSelected(position.botId)
    setEntryBot(position.entryBot ?? null)
    setAuthority(position.authority)
    setInitialThread(position.threadId)
    setInitialVoice(position.conversation ?? null)
    const view = position.view
    setInitialWorkbench(
      view
        ? {
            ...view,
            requestId: String(revision),
            parameters: view.restoreLayout ? { ...view.parameters, historyVisit: String(revision) } : view.parameters
          }
        : null
    )
    if (!position.entryBot)
      rememberSession({ botId: position.botId, threadId: position.threadId, conversation: position.conversation })
  }
  const active = history.entries[history.index]
  const activeAssistantId = active && 'conversation' in active ? active.conversation?.assistantId : undefined
  const activeBotId =
    activeAssistantId && (bot?.assistantId || bot?.id) !== activeAssistantId
      ? (bots.find((item) => (item.assistantId || item.id) === activeAssistantId)?.id ?? null)
      : (bot?.id ?? null)
  const openWorkbench = async (target: WorkbenchNavigation, conversation?: OpenConversationAction) => {
    if (!(await projectNavigation.leave())) return false
    const revision = ++navigationVersion.current
    const entry = await invoke('resolveWorkbenchEntry', target)
    if (bindingRef.current !== binding || navigationVersion.current !== revision) return false
    const current = runtimeScope.current
    const reuse =
      !selectedGroup &&
      current?.assistantId === entry.assistantId &&
      current.projectId === entry.projectId &&
      current.organizationId === entry.organizationId
    const listed =
      entry.organizationId === state.profile?.organizationId
        ? bots.find((item) => (item.assistantId || item.id) === entry.assistantId)
        : undefined
    const owner = (reuse && bot) || listed || entry.bot
    const view = { ...entry, requestId: String(revision) }
    const previous = currentPosition()
    const session = conversation
      ? {
          threadId: conversation.threadId,
          conversation: {
            assistantId: entry.assistantId,
            conversationId: conversation.conversationId,
            ...(entry.projectId ? { projectId: entry.projectId } : {})
          }
        }
      : reuse && previous && 'botId' in previous
        ? previous
        : { threadId: null }
    writeHistory(
      visit(historyRef.current, {
        ...session,
        botId: owner.id,
        entryBot: owner,
        workspaceId: '',
        authority: view,
        ...(conversation ? {} : { view })
      })
    )
    setAuthority(view)
    setEntryBot(owner)
    setInitialWorkbench(conversation ? null : view)
    setInboxScope(null)
    showExperts()
    setWorkspaceId('')
    setOnboardingDismissed(true)
    if (!reuse || conversation) {
      setNotice(undefined)
      setInitialThread(session.threadId)
      setInitialVoice('conversation' in session ? (session.conversation ?? null) : null)
      setSelectionVersion((value) => value + 1)
    }
    return true
  }
  return (
    <div className="contents" onInvalidCapture={localizeValidation} onInputCapture={clearValidation}>
      <div className={settings ? 'hidden' : 'contents'} inert={settings}>
        {state.profile ? (
          <NotificationProvider
            key={binding}
            onWorkbench={openWorkbench}
            suspended={settings || catalog || createGroup}
            activeThreadId={
              !inboxVisible && !projectNavigation.active && chatVisible && !selectedGroup && !settings && !catalog
                ? (notice?.threadId ?? initialThread)
                : null
            }
            onOpen={async (item) => {
              if (item.kind === 'pipeline.event' && item.action) {
                if (
                  !(await openWorkbench(
                    {
                      target: 'workbench.view',
                      assistantId: item.action.assistantId,
                      organizationId: item.presentation.workbench.organizationId,
                      projectId: item.source.projectId,
                      viewKey: 'platform.project-tasks__timeline'
                    },
                    item.action
                  ))
                )
                  throw new Error(t('Unavailable'))
              } else if (item.action && !(await openConversation(item.action))) throw new Error(t('Unavailable'))
            }}
          >
            <VoiceProvider
              key={`${binding}:${state.config.apiUrl}`}
              onOpen={async (target) => {
                if (!(await selectBot(target.botId, target.threadId, botWorkspace(target.botId)))) return
                if (target.conversationId)
                  setInitialVoice({ assistantId: target.assistantId, conversationId: target.conversationId })
              }}
            >
              <div className="flex h-full">
                <AssistantPreviewScope key={binding}>
                  <Sidebar
                    key={binding}
                    state={state}
                    bots={visibleBots}
                    bosi={
                      state.profile.organizationId && !bosiEntry.loading
                        ? {
                            bot:
                              bots.find((item) => (item.assistantId || item.id) === bosiEntry.setup?.assistantId) ??
                              null,
                            initialized:
                              !!bosiEntry.setup?.assistantId &&
                              (!bosiEntry.setup.progress || bosiEntry.setup.progress.phase === 'ready'),
                            selected: showOnboarding,
                            onSelect: openBosi
                          }
                        : undefined
                    }
                    workspaceId={workspace?.id ?? ''}
                    workspaces={workspaceOptions}
                    onWorkspace={setWorkspaceId}
                    workspaceError={workspaceError}
                    retryWorkspaces={() => setWorkspaceRevision((value) => value + 1)}
                    selected={
                      showOnboarding || selectedGroup || !bots.some((item) => item.id === activeBotId)
                        ? null
                        : activeBotId
                    }
                    selectedProject={projectNavigation.current?.project.id}
                    onProjectDirectory={lastNavigation.onDirectory}
                    onSelectProject={async (project) => {
                      if (!(await projectNavigation.open(project))) return
                      navigationVersion.current++
                      setInboxScope(null)
                    }}
                    canGoBack={projectNavigation.active || historyIndex(-1) >= 0}
                    canGoForward={
                      projectNavigation.active
                        ? !!projectNavigation.current?.bot && !projectNavigation.current.chat
                        : historyIndex(1) >= 0
                    }
                    onNavigate={(direction) => {
                      if (!projectNavigation.active) navigateHistory(direction)
                      else if (direction === 1) projectNavigation.chat()
                      else if (projectNavigation.current?.chat) projectNavigation.page()
                      else void projectNavigation.leave()
                    }}
                    navigationTab={navigationTab}
                    onNavigationTab={setNavigationTab}
                    groupList={groupList}
                    selectedGroup={selectedGroup}
                    groupRevision={groupRevision}
                    onSelectGroup={selectGroup}
                    onCreateGroup={() => setCreateGroup(true)}
                    pending={pending}
                    error={error}
                    onSelect={selectBot}
                    notice={notice}
                    onBotRemoved={async () => {
                      if (!(await loadBots())) throw new Error(t('Could not load Bots.'))
                    }}
                    onBotSaved={async (id) => {
                      await loadBots()
                      await selectBot(id)
                    }}
                    onDescriptionSaved={(id, description) => {
                      setBots((items) => items.map((bot) => (bot.id === id ? { ...bot, description } : bot)))
                      void selectBot(id)
                    }}
                    onRefresh={() => void loadBots()}
                    onRefreshOrganizations={async () => {
                      try {
                        setState(await invoke('refreshProfile'))
                      } catch (error) {
                        if (error instanceof HostError && error.status === 409) return
                        setError(error instanceof Error ? error.message : t('Could not switch organization.'))
                        if (error instanceof HostError && error.status === 401) setState(await invoke('logout'))
                      }
                    }}
                    onInbox={async (opener) => {
                      if (!(await projectNavigation.leave())) return
                      navigationVersion.current++
                      inboxOpener.current = opener
                      setInboxScope(binding)
                    }}
                    onSettings={() => openSettings()}
                    onUsage={() => openSettings('usage')}
                    onBrowse={() => setCatalog(true)}
                    onLogout={signOut}
                    onOrganization={async (id) => {
                      if (leaveGuard.current && !(await leaveGuard.current())) return
                      request.current++
                      setBots([])
                      setSelected(null)
                      setPending(true)
                      try {
                        setState(await invoke('selectOrganization', id))
                      } catch (error) {
                        setError(error instanceof Error ? error.message : t('Could not switch organization.'))
                        setPending(false)
                      }
                    }}
                  />
                </AssistantPreviewScope>
                {inboxVisible && (
                  <main className="flex min-w-0 flex-1 flex-col">
                    <PersonalEventInbox
                      onOpenConversation={openConversation}
                      key={binding}
                      onClose={() => {
                        setInboxScope(null)
                        inboxOpener.current?.focus()
                      }}
                    />
                  </main>
                )}
                {projectNavigation.current && (
                  <ProjectWorkspace
                    key={`${binding}:${projectNavigation.current.project.id}`}
                    navigation={projectNavigation}
                    position={lastNavigation.position}
                    onPosition={lastNavigation.updatePosition}
                    onOpenWorkbench={openWorkbench}
                    onOpenConversation={openConversation}
                    state={state}
                    dark={dark}
                  />
                )}
                <main
                  className={inboxVisible || projectNavigation.active ? 'hidden' : 'flex min-w-0 flex-1 flex-col'}
                  inert={inboxVisible || projectNavigation.active}
                >
                  {showOnboarding && state.profile.organizationId ? (
                    <BosiOnboarding
                      key={`${binding}:${bosiVisit}`}
                      onSetup={bosiEntry.update}
                      organizationId={state.profile.organizationId}
                      onReady={async (id, threadId) => {
                        if (bindingRef.current !== binding) return
                        if (!bots.some((item) => item.id === id)) {
                          const navigation = navigationVersion.current
                          let available = false
                          let next = nextStartupPage.current
                          while (next) {
                            const page = await next
                            if (bindingRef.current !== binding || navigation !== navigationVersion.current) return
                            available = page.bots.some((item) => item.id === id)
                            if (available || !page.next || next === nextStartupPage.current) break
                            next = nextStartupPage.current
                          }
                          if (!available) available = (await loadBots())?.some((item) => item.id === id) ?? false
                          if (bindingRef.current !== binding || navigation !== navigationVersion.current) return
                          if (!available)
                            throw new Error(
                              t(
                                'The assistant is not available yet. Check its publishing status and access permissions, then retry.'
                              )
                            )
                        }
                        await selectBot(id, threadId)
                      }}
                    />
                  ) : bot || selectedGroup ? (
                    <div className={chatVisible ? 'contents' : 'hidden'} inert={!chatVisible}>
                      <ChatPanel
                        key={binding}
                        groupId={selectedGroup}
                        selectionVersion={selectionVersion}
                        initialThread={initialThread}
                        initialWorkbench={initialWorkbench}
                        initialVoice={initialVoice}
                        onConversationRead={onConversationRead}
                        onOpenConversation={openConversation}
                        onOpenWorkbench={openWorkbench}
                        organizationId={state.profile.organizationId}
                        preferencesKey={state.profile.user.id}
                        onRuntimeScope={(scope) => {
                          runtimeScope.current = scope
                        }}
                        authority={authority}
                        onNavigateSession={(source, destination, view) => {
                          const current = currentChatPosition(source)
                          if (!current) return
                          const origin = { ...positionFor(source), view: view ?? current.view }
                          const next = positionFor(destination)
                          const target = bots.find(
                            (item) => (item.assistantId || item.id) === destination.conversation?.assistantId
                          )
                          if (workspace && target && target.workspaceId !== workspace.id) {
                            next.workspaceId = ''
                            setWorkspaceId('')
                          }
                          writeHistory(visit(historyRef.current, next, origin))
                        }}
                        onHistoryUpdate={(visitId, parameters) => {
                          const current = currentPosition()
                          if (
                            bindingRef.current !== binding ||
                            selectionRef.current !== selectionVersion ||
                            visitId !== initialWorkbench?.requestId ||
                            !current ||
                            !('view' in current) ||
                            !current.view?.restoreLayout
                          )
                            return
                          // Updating the viewport does not change the arrow buttons or the selected Assistant.
                          historyRef.current = updatePosition(historyRef.current, {
                            ...current,
                            view: { ...current.view, parameters: { ...current.view.parameters, ...parameters } }
                          })
                        }}
                        onSessionChange={trackSession}
                        bot={bot}
                        config={{ ...state.config, appearance, locale }}
                        dark={dark}
                        onAppearanceSaved={async () => {
                          await loadBots()
                        }}
                      />
                    </div>
                  ) : null}
                  {!showOnboarding && (!chatVisible || (!bot && !selectedGroup)) && (
                    <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-10 text-center">
                      <BotIcon className="mb-5 size-10 text-primary" />
                      <h1 className="text-xl font-semibold">
                        {pending ? t('Getting your Bots ready') : t('Start with a Bot')}
                      </h1>
                      <p className="mt-3 max-w-md text-sm leading-6 text-muted-foreground">
                        {pending
                          ? t('Connecting to your Xpert workspace…')
                          : t('Choose a Bot from the sidebar, or add experts, apps and assistants from the catalog.')}
                      </p>
                      {!pending && (
                        <Button variant="outline" className="mt-6" onClick={() => setCatalog(true)}>
                          {t('Discover & add')}
                        </Button>
                      )}
                    </div>
                  )}
                </main>
              </div>
            </VoiceProvider>
          </NotificationProvider>
        ) : (
          <Login state={state} onLogin={setState} onSettings={() => openSettings('connection')} />
        )}
      </div>
      {createGroup && state.profile?.organizationId && (
        <CreateGroupDialog
          key={binding}
          onClose={() => setCreateGroup(false)}
          onCreated={async (id) => {
            setCreateGroup(false)
            await selectGroup(id, true)
          }}
        />
      )}
      {settings && (
        <ConnectionSettings
          config={state.config}
          connectionDefaults={state.connectionDefaults}
          signedIn={!!state.profile}
          userName={state.profile?.user.name}
          usageContext={
            state.profile
              ? {
                  key: `${state.config.apiUrl}:${state.profile.user.tenantId}:${state.profile.user.id}:${state.profile.organizationId}`,
                  organizationName: state.profile.organizations.find((org) => org.id === state.profile?.organizationId)
                    ?.name
                }
              : undefined
          }
          initialSection={settingsSection}
          onPreview={setPreview}
          onClose={() => {
            setPreview(null)
            setSettings(false)
            requestAnimationFrame(() => settingsOpener.current?.focus())
          }}
          onSave={async (config) => {
            const next = await invoke('configure', config)
            setState(next)
            return next.config
          }}
        />
      )}
      {catalog && state.profile && (
        <CatalogDialog
          sessionCache={catalogCache}
          key={binding}
          workspace={workspace}
          workspaces={workspaceOptions}
          workspacesLoading={workspacesLoading}
          onTemplateCreated={() => void loadBots({ background: true })}
          onWorkspace={setWorkspaceId}
          workspaceError={workspaceError}
          retryWorkspaces={() => setWorkspaceRevision((value) => value + 1)}
          templateId={linkedTemplate ?? undefined}
          installationScope={binding}
          organizationId={state.profile.organizationId || ''}
          organization={
            state.profile.organizations.find((org) => org.id === state.profile?.organizationId)?.name ||
            t('Current organization')
          }
          webUrl={state.config.webUrl}
          onClose={() => {
            setCatalog(false)
            if (linkedTemplate) void window.xpertDesktop?.templateLinks?.dismiss(linkedTemplate)
            setLinkedTemplate(null)
          }}
          onUse={async (id) => {
            const current = ++request.current
            setPending(true)
            try {
              const items = await invoke('listBots')
              if (current !== request.current)
                throw new Error(t('The organization changed. Select an assistant again.'))
              setBots(items)
              if (!items.some((item) => item.id === id))
                throw new Error(
                  t(
                    'The assistant is not available yet. Check its publishing status and access permissions, then retry.'
                  )
                )
              if (!(await selectBot(id, null, botWorkspace(id, items)))) return
              setError('')
              setCatalog(false)
              if (linkedTemplate) await window.xpertDesktop?.templateLinks?.dismiss(linkedTemplate)
              setLinkedTemplate(null)
            } finally {
              if (current === request.current) setPending(false)
            }
          }}
        />
      )}
    </div>
  )
}

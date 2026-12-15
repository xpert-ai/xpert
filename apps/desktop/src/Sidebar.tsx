import { ProjectDirectory } from './projects/ProjectDirectory'
import type { ProjectDirectoryItem } from '@xpert-ai/contracts'
import { BosiEntry, type BosiNavigationEntry } from './bosi/BosiEntry'
import { WorkspaceSwitcher } from './WorkspaceSwitcher'
import type { DiscoveryWorkspace } from './catalog-types'
import { DesktopAddMenu } from './groups/DesktopAddMenu'
import { GroupItem } from './groups/GroupItem'
import { GroupMembershipNotice } from './groups/GroupMembershipNotice'
import { useGroupList } from './groups/useGroupList'
import { conversationGroups, type ConversationRow } from './conversation-list-model'
import { t } from './i18n'
import { useEffect, useRef, useState } from 'react'
import { Button, Input } from '@xpert-ai/shadcn-ui'
import {
  ArrowLeft,
  ArrowRight,
  LoaderCircle,
  PanelLeft,
  Plus,
  RefreshCw,
  Search,
  X,
  Folder,
  Users
} from '@/icons/hugeicons'
import { AssistantItem, type AssistantAction } from './AssistantItems'
import { AssistantDialog } from './AssistantDialog'
import { useAssistantList } from './useAssistantList'
import { SidebarScrollArea } from './SidebarScrollArea'
import { assistantRows, type AssistantRow } from './assistant-list-model'
import { SidebarResizer } from './SidebarResizer'
import type { ConversationNotice } from './assistant-list-types'
import { invoke } from './host'
import { SidebarAccount } from './SidebarAccount'
import type { AppState, Bot } from './types'

export function Sidebar({
  state,
  selectedProject,
  onSelectProject,
  bots,
  bosi,
  selected,
  canGoBack,
  canGoForward,
  onNavigate,
  workspaceId,
  workspaces,
  onWorkspace,
  workspaceError,
  retryWorkspaces,
  pending,
  error,
  onSelect,
  onRefresh,
  onOrganization,
  onRefreshOrganizations,
  onInbox,
  onSettings,
  onBrowse,
  onLogout,
  notice,
  onBotSaved,
  onBotRemoved,
  onDescriptionSaved,
  selectedGroup,
  groupRevision,
  onSelectGroup,
  onCreateGroup
}: {
  selectedProject?: string
  onSelectProject?: (project: ProjectDirectoryItem) => void
  canGoBack: boolean
  canGoForward: boolean
  onNavigate: (offset: -1 | 1) => void
  workspaceId: string
  workspaces: DiscoveryWorkspace[]
  onWorkspace: (id: string) => void
  workspaceError: string
  retryWorkspaces: () => void
  selectedGroup: string | null
  groupRevision: number
  onSelectGroup: (id: string) => void
  onCreateGroup: () => void
  state: AppState
  bots: Bot[]
  bosi?: BosiNavigationEntry
  selected: string | null
  pending: boolean
  error: string
  onSelect: (id: string, threadId?: string | null) => void
  onRefresh: () => void
  onOrganization: (id: string) => void
  onRefreshOrganizations: () => void
  onInbox: (opener: HTMLElement | null) => void
  onSettings: () => void
  onBrowse: () => void
  onLogout: () => void
  notice?: ConversationNotice
  onBotSaved: (id: string) => Promise<void>
  onBotRemoved: () => Promise<void>
  onDescriptionSaved: (id: string, description: string) => void
}) {
  const [navigationTab, setNavigationTab] = useState<'experts' | 'projects'>('experts')
  const [projectsVisited, setProjectsVisited] = useState(false)
  const [query, setQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const list = useAssistantList(
    `${state.config.apiUrl}:${state.profile?.user.id}:${state.profile?.organizationId}`,
    bots.map((bot) => bot.id).join(','),
    notice
  )
  const groupList = useGroupList(
    `${state.config.apiUrl}:${state.profile?.user.id}:${state.profile?.organizationId}`,
    groupRevision,
    selectedGroup
  )
  const [archivedGroups, setArchivedGroups] = useState(false)
  const collapsed = list.sidebar.collapsed
  const [dialog, setDialog] = useState<{ bot: Bot; mode: 'edit' | 'duplicate' | 'section' } | null>(null)
  const [feedback, setFeedback] = useState('')
  const setLayout = (width: number, collapsed: boolean) =>
    list.setSidebar((current) => ({ ...current, width, collapsed }))
  const saveLayout = (width: number, collapsed: boolean) =>
    void list.run(() => list.update({ action: 'layout', width, collapsed }))
  const setCollapsed = (value: boolean) => {
    setLayout(list.sidebar.width, value)
    saveLayout(list.sidebar.width, value)
  }
  const rows = assistantRows(bots, list.sidebar, list.activities, query)
  const bosiNavigation = bosi && (!bosi.initialized || !bosi.bot)
  const bosiVisible =
    !!bosiNavigation &&
    !archivedGroups &&
    `${bosi.bot?.name ?? 'Bosi'} ${bosi.bot?.description ?? ''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())
  const visibleGroups = workspaceId ? [] : groupList.items
  const conversationCount =
    bots.length +
    (bosi && !bots.some((bot) => bot.id === bosi.bot?.id) ? 1 : 0) +
    visibleGroups.filter((group) => !group.archived).length
  const groups = conversationGroups(
    rows.filter((row) => !bosiNavigation || row.bot.id !== bosi?.bot?.id),
    visibleGroups,
    list.sidebar,
    query,
    archivedGroups
  )
  const loadingAssistants = pending && bots.length === 0
  const pinned = groups.find((group) => group.kind === 'pinned')?.rows ?? []
  const groupLabel = (group: (typeof groups)[number]) =>
    group.kind === 'section' || group.kind === 'domain' ? group.name : t(group.name)
  const selectRow = (row: AssistantRow, threadId?: string | null) => {
    if (row.preference?.unreadAt)
      void list.run(() => list.update({ action: 'unread', botId: row.bot.id, unread: false }))
    onSelect(
      row.bot.id,
      threadId === undefined
        ? row.activity?.latestUnreadThreadId || row.activity?.latestConversationThreadId || null
        : threadId
    )
  }
  const action = (row: AssistantRow, action: AssistantAction) => {
    if (action === 'edit' || action === 'duplicate' || action === 'section') {
      setDialog({ bot: row.bot, mode: action })
      return
    }
    void list.run(async () => {
      if (action === 'pin') await list.update({ action: 'pin', botId: row.bot.id, pinned: !row.preference?.pinnedAt })
      if (action === 'unread') {
        if (row.unread) {
          list.setSidebar(await invoke('markAllBotRead', row.bot.id))
          await list.refresh(false)
        } else await list.update({ action: 'unread', botId: row.bot.id, unread: true })
      }
      if (action === 'copy') {
        const threadId = notice?.botId === row.bot.id ? notice.threadId : null
        const resolveId = async () => {
          const id = threadId
            ? (await invoke('botConversation', { botId: row.bot.id, threadId })).id
            : row.activity?.latestConversationId
          if (!id) throw new Error(t('No conversation is available yet.'))
          return new Blob([id], { type: 'text/plain' })
        }
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': resolveId() })])
        setFeedback(t('Conversation ID copied.'))
      }
    })
  }
  const renderRow = (row: AssistantRow, mode: 'list' | 'pinned' | 'compact' = 'list') => (
    <AssistantItem
      key={row.bot.id}
      row={row}
      mode={mode}
      preview={mode === 'compact' || !collapsed}
      selected={selected}
      sidebar={list.sidebar}
      busy={list.busy}
      onSelect={selectRow}
      onAction={action}
      onMove={(row, sectionId) => void list.run(() => list.update({ action: 'move', botId: row.bot.id, sectionId }))}
    />
  )
  const renderBosi = (compact = false) => bosiVisible && bosi && <BosiEntry entry={bosi} compact={compact} />
  const renderConversation = (row: ConversationRow, mode: 'list' | 'pinned' | 'compact' = 'list') =>
    row.purpose === 'group' ? (
      <GroupItem
        key={`group:${row.group.id}`}
        group={row.group}
        mode={mode}
        selected={selectedGroup}
        onSelect={onSelectGroup}
        onChange={groupList.change}
      />
    ) : (
      renderRow(row.assistant, mode)
    )
  const sections = groups.filter((group) => group.kind !== 'pinned')
  const searchInput = useRef<HTMLInputElement>(null)
  const searchButton = useRef<HTMLButtonElement>(null)
  const profile = state.profile!
  const isMac = window.xpertDesktop?.platform === 'darwin'
  useEffect(() => {
    window.xpertDesktop?.setSidebarCollapsed?.(collapsed)
  }, [collapsed])
  useEffect(() => () => window.xpertDesktop?.setSidebarCollapsed?.(false), [])
  useEffect(() => {
    if (searchOpen && !collapsed) searchInput.current?.focus()
  }, [searchOpen, collapsed])
  const closeSearch = () => {
    setQuery('')
    setSearchOpen(false)
    searchButton.current?.focus()
  }
  return (
    <aside
      aria-label={t('Bot navigation')}
      className="@container/sidebar relative flex h-full shrink-0 flex-col border-r bg-muted/35"
      style={{ width: collapsed ? 72 : `min(${list.sidebar.width}px, max(240px, calc(100vw - 360px)))` }}
    >
      {!collapsed && <SidebarResizer width={list.sidebar.width} onChange={setLayout} onCommit={saveLayout} />}
      <div
        className={`window-drag flex shrink-0 gap-1 text-muted-foreground ${collapsed ? `justify-center ${isMac ? 'h-[88px] items-end' : 'h-[48px] items-center'}` : `h-[48px] items-center pr-4 ${isMac ? 'pt-[2px] pl-[88px]' : 'pl-5'}`}`}
      >
        <Button
          size="icon"
          variant="ghost"
          className={`shrink-0 ${collapsed ? 'size-12' : 'size-8'}`}
          aria-label={collapsed ? t('Expand sidebar') : t('Collapse sidebar')}
          aria-expanded={!collapsed}
          aria-controls="bot-sidebar-content"
          title={collapsed ? t('Expand sidebar') : t('Collapse sidebar')}
          onClick={() => setCollapsed(!collapsed)}
        >
          <PanelLeft className={collapsed ? 'size-5' : 'size-4'} />
        </Button>
        {!collapsed && (
          <>
            <Button
              size="icon"
              variant="ghost"
              className="size-8"
              aria-label={t('Navigate back')}
              title={t('Navigate back')}
              disabled={pending || !canGoBack}
              onClick={() => onNavigate(-1)}
            >
              <ArrowLeft className="size-4" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="size-8"
              aria-label={t('Navigate forward')}
              title={t('Navigate forward')}
              disabled={pending || !canGoForward}
              onClick={() => onNavigate(1)}
            >
              <ArrowRight className="size-4" />
            </Button>
          </>
        )}
      </div>
      {collapsed && navigationTab === 'experts' && (
        <div className="flex min-h-0 flex-1 flex-col items-center">
          <Button
            size="icon"
            variant="ghost"
            className="mb-2 size-12 shrink-0 text-muted-foreground"
            aria-label={t('Search conversations')}
            title={t('Search conversations')}
            onClick={() => {
              setCollapsed(false)
              setSearchOpen(true)
            }}
          >
            <Search className="size-5" />
          </Button>
          <SidebarScrollArea
            kind="assistants"
            label={t('Conversation avatars')}
            className="flex flex-col items-center gap-1 px-1 py-1"
          >
            {loadingAssistants && (
              <span
                role="status"
                aria-label={t('Loading assistants')}
                className="flex size-12 shrink-0 items-center justify-center"
              >
                <LoaderCircle className="size-5 animate-spin text-muted-foreground" />
              </span>
            )}
            {!pending && error && (
              <Button
                size="icon"
                variant="ghost"
                className="size-12 shrink-0"
                aria-label={t('Reload assistants')}
                title={error}
                onClick={() => {
                  onRefresh()
                  groupList.reload()
                }}
              >
                <RefreshCw />
              </Button>
            )}
            {groupList.membershipRequired && <GroupMembershipNotice compact onRefresh={groupList.reload} />}
            {renderBosi(true)}
            {groups
              .filter((group) => group.rows.length)
              .map((group, index) => (
                <section
                  key={group.id}
                  aria-label={groupLabel(group)}
                  className="flex w-full flex-col items-center gap-1"
                >
                  {index > 0 && <div role="separator" className="my-2 w-8 shrink-0 border-t" />}
                  {group.rows.map((row) => renderConversation(row, 'compact'))}
                </section>
              ))}
          </SidebarScrollArea>
          <DesktopAddMenu
            onBrowse={onBrowse}
            onCreateGroup={onCreateGroup}
            archivedGroups={archivedGroups}
            onArchivedGroups={() => setArchivedGroups(!archivedGroups)}
            compact={true}
          />
        </div>
      )}
      <div
        id="bot-sidebar-content"
        className={collapsed && navigationTab === 'experts' ? 'hidden' : 'flex min-h-0 flex-1 flex-col'}
      >
        <div
          className={
            collapsed
              ? 'hidden'
              : 'flex shrink-0 flex-col items-start gap-(--desktop-navigation-gap) px-4 py-(--desktop-navigation-gap)'
          }
        >
          <WorkspaceSwitcher
            mode="organization"
            profile={profile}
            workspaces={workspaces}
            workspaceId={workspaceId}
            onWorkspace={onWorkspace}
            pending={pending}
            error={workspaceError}
            onRefreshOrganizations={onRefreshOrganizations}
            onRefreshWorkspaces={retryWorkspaces}
            onOrganization={onOrganization}
          />
          <div
            role="tablist"
            aria-label={t('Navigation')}
            className="grid w-full grid-cols-2 gap-1 rounded-lg bg-muted p-0.5"
          >
            {(['experts', 'projects'] as const).map((tab) => (
              <Button
                key={tab}
                role="tab"
                id={`navigation-${tab}`}
                aria-selected={navigationTab === tab}
                tabIndex={navigationTab === tab ? 0 : -1}
                onKeyDown={(event) => {
                  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
                  event.preventDefault()
                  const next =
                    event.key === 'Home'
                      ? 'experts'
                      : event.key === 'End'
                        ? 'projects'
                        : tab === 'experts'
                          ? 'projects'
                          : 'experts'
                  setNavigationTab(next)
                  if (next === 'projects') setProjectsVisited(true)
                  document.getElementById(`navigation-${next}`)?.focus()
                }}
                aria-controls={`directory-${tab}`}
                variant="ghost"
                className={`h-(--desktop-control-size) gap-2 ${navigationTab === tab ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground'}`}
                onClick={() => {
                  setNavigationTab(tab)
                  if (tab === 'projects') setProjectsVisited(true)
                }}
              >
                {tab === 'experts' ? <Users className="size-4" /> : <Folder className="size-4" />}
                {t(tab === 'experts' ? 'Experts' : 'Projects')}
              </Button>
            ))}
          </div>
        </div>
        <div
          role={collapsed ? undefined : 'tabpanel'}
          id="directory-projects"
          aria-labelledby="navigation-projects"
          className={navigationTab === 'projects' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}
          inert={navigationTab !== 'projects'}
        >
          {projectsVisited && (
            <ProjectDirectory
              key={profile.organizationId}
              organizationId={profile.organizationId}
              compact={collapsed}
              selected={selectedProject}
              onSelect={(project) => onSelectProject?.(project)}
            />
          )}
        </div>
        <div
          role="tabpanel"
          id="directory-experts"
          aria-labelledby="navigation-experts"
          className={navigationTab === 'experts' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}
          inert={navigationTab !== 'experts'}
        >
          <div className="flex shrink-0 items-center gap-1 px-4 pb-(--desktop-navigation-gap)">
            {searchOpen ? (
              <div id="bot-search" className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  ref={searchInput}
                  aria-label={t('Search conversations')}
                  placeholder={t('Search conversations')}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') closeSearch()
                  }}
                  className="h-(--desktop-control-size) bg-background/60 pl-8 shadow-none"
                />
              </div>
            ) : (
              <div className="flex min-w-0 flex-1 items-center gap-1">
                <WorkspaceSwitcher
                  mode="workspace"
                  profile={profile}
                  workspaces={workspaces}
                  workspaceId={workspaceId}
                  onWorkspace={onWorkspace}
                  pending={pending}
                  error={workspaceError}
                  onRefreshOrganizations={onRefreshOrganizations}
                  onRefreshWorkspaces={retryWorkspaces}
                  onOrganization={onOrganization}
                />
                {conversationCount > 0 && (
                  <span
                    className="hidden shrink-0 text-xs tabular-nums text-muted-foreground @min-[18rem]/sidebar:inline"
                    aria-label={`${t('Conversations')} ${conversationCount}`}
                    title={`${t('Conversations')} ${conversationCount}`}
                  >
                    {conversationCount}
                  </span>
                )}
              </div>
            )}
            <Button
              ref={searchButton}
              size="icon"
              variant="ghost"
              className="size-(--desktop-control-size) shrink-0 text-muted-foreground"
              aria-label={searchOpen ? t('Close search') : t('Search conversations')}
              title={searchOpen ? t('Close search') : t('Search conversations')}
              aria-expanded={searchOpen}
              aria-controls="bot-search"
              onClick={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
            >
              {searchOpen ? <X className="size-[18px]" /> : <Search className="size-[18px]" />}
            </Button>
            {!searchOpen && (
              <>
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-(--desktop-control-size) shrink-0 text-muted-foreground"
                  aria-label={t('Refresh Bots')}
                  title={t('Refresh Bots')}
                  disabled={pending}
                  onClick={() => {
                    onRefresh()
                    groupList.reload()
                  }}
                >
                  <RefreshCw className={pending ? 'animate-spin' : ''} />
                </Button>
                <DesktopAddMenu
                  onBrowse={onBrowse}
                  onCreateGroup={onCreateGroup}
                  archivedGroups={archivedGroups}
                  onArchivedGroups={() => setArchivedGroups(!archivedGroups)}
                  compact={false}
                />
              </>
            )}
          </div>
          <SidebarScrollArea
            kind="assistants"
            label={t('Conversations')}
            className="space-y-[var(--desktop-row-gap)] px-3 pb-2"
          >
            {loadingAssistants && (
              <p role="status" className="flex items-center gap-2 px-3 py-5 text-sm text-muted-foreground">
                <LoaderCircle className="size-4 animate-spin" />
                {t('Loading Bots…')}
              </p>
            )}
            {error && (
              <div className="px-3 py-4">
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-3"
                  onClick={() => {
                    onRefresh()
                    groupList.reload()
                  }}
                >
                  {t('Retry')}
                </Button>
              </div>
            )}
            {groupList.membershipRequired && <GroupMembershipNotice onRefresh={groupList.reload} />}
            {groupList.error && (
              <p role="alert" className="px-2 py-2 text-xs text-destructive">
                {groupList.error}
                <button className="ml-2 underline" onClick={groupList.reload}>
                  {t('Retry')}
                </button>
              </p>
            )}
            {archivedGroups && (
              <div className="flex items-center justify-between px-2 py-2 text-xs text-muted-foreground">
                <span>{t('Archived groups')}</span>
                <Button variant="ghost" size="sm" onClick={() => setArchivedGroups(false)}>
                  {t('Active groups')}
                </Button>
              </div>
            )}
            {list.error && (
              <div className="px-2 py-2 text-xs text-destructive" role="alert">
                {list.error}
                <button className="ml-2 underline" onClick={() => void list.refresh()}>
                  {t('Retry')}
                </button>
              </div>
            )}
            {feedback && (
              <p role="status" className="px-2 py-1 text-xs text-muted-foreground" onClick={() => setFeedback('')}>
                {feedback}
              </p>
            )}
            {renderBosi()}
            {pinned.length > 0 && (
              <section aria-label={t('Pinned conversations')} className="mb-3 border-b pb-3">
                <div className="grid grid-cols-[repeat(auto-fill,minmax(84px,1fr))] gap-1">
                  {pinned.map((row) => renderConversation(row, 'pinned'))}
                </div>
              </section>
            )}
            {sections.map(
              (section, index) =>
                section.rows.length > 0 && (
                  <section
                    key={section.id}
                    aria-label={groupLabel(section)}
                    className={index > 0 ? 'border-t pt-2' : ''}
                  >
                    {(section.kind === 'domain' || sections.length > 1 || list.sidebar.sections.length > 0) && (
                      <h3 className="px-2 pt-3 pb-1 text-xs font-medium text-muted-foreground">
                        {groupLabel(section)}
                      </h3>
                    )}
                    <div className="space-y-[var(--desktop-row-gap)]">
                      {section.rows.map((row) => renderConversation(row))}
                    </div>
                  </section>
                )
            )}
            {!pending && !error && !bosiVisible && !groups.some((group) => group.rows.length) && (
              <p className="px-3 py-6 text-sm leading-6 text-muted-foreground">
                {archivedGroups
                  ? t('No archived groups')
                  : query
                    ? t('No matching conversations.')
                    : t('No Bots are available in this workspace. Publish an assistant in Xpert, then refresh.')}
              </p>
            )}
          </SidebarScrollArea>
        </div>
      </div>
      <SidebarAccount
        profile={profile}
        webUrl={state.config.webUrl}
        compact={collapsed}
        onInbox={onInbox}
        onSettings={onSettings}
        onLogout={onLogout}
      />
      {dialog && (
        <AssistantDialog
          onOpenConversation={onSelect}
          onDescriptionSaved={onDescriptionSaved}
          bot={dialog.bot}
          webUrl={state.config.webUrl}
          mode={dialog.mode}
          onClose={() => setDialog(null)}
          onSidebar={list.setSidebar}
          onRemoved={async () => {
            await onBotRemoved()
            list.setSidebar(await invoke('sidebarState'))
            await list.refresh()
          }}
          onSaved={async (id) => {
            await onBotSaved(id)
            list.setSidebar(await invoke('sidebarState'))
            await list.refresh()
          }}
        />
      )}
    </aside>
  )
}

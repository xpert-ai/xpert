import { ProjectDirectory } from './projects/ProjectDirectory'
import type { ProjectDirectoryItem } from '@xpert-ai/contracts'
import { BosiEntry, type BosiNavigationEntry } from './bosi/BosiEntry'
import { WorkspaceSwitcher } from './WorkspaceSwitcher'
import type { DiscoveryWorkspace } from './catalog-types'
import { DirectoryToolbar } from './DirectoryToolbar'
import { GroupDirectory } from './groups/GroupDirectory'
import type { useGroupList } from './groups/useGroupList'
import { assistantSections } from './conversation-list-model'
import { t } from './i18n'
import { useEffect, useState } from 'react'
import { Button } from '@xpert-ai/shadcn-ui'
import {
  ArrowLeft,
  ArrowRight,
  LoaderCircle,
  PanelLeft,
  Plus,
  RefreshCw,
  Search,
  UserRound,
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

const tabs = ['experts', 'groups', 'projects'] as const
export type NavigationTab = (typeof tabs)[number]

export function Sidebar({
  navigationTab,
  onNavigationTab,
  groupList,
  state,
  selectedProject,
  onProjectDirectory,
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
  onSharing,
  onRefresh,
  onOrganization,
  onRefreshOrganizations,
  onInbox,
  onSettings,
  onUsage,
  onApplications,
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
  navigationTab: NavigationTab
  onNavigationTab: (tab: NavigationTab) => void
  groupList: ReturnType<typeof useGroupList>
  selectedProject?: string
  onProjectDirectory?: (items: ProjectDirectoryItem[]) => void
  onSelectProject?: (project: ProjectDirectoryItem, assistantId?: string) => void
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
  onSharing: (assistantId: string) => Promise<boolean>
  onRefresh: () => void
  onOrganization: (id: string) => void
  onRefreshOrganizations: () => void
  onInbox: (opener: HTMLElement | null) => void
  onSettings: () => void
  onUsage: () => void
  onApplications?: () => void
  onBrowse: () => void
  onLogout: () => void
  notice?: ConversationNotice
  onBotSaved: (id: string) => Promise<void>
  onBotRemoved: () => Promise<void>
  onDescriptionSaved: (id: string, description: string) => void
}) {
  const [projectsVisited, setProjectsVisited] = useState(false)
  const showProjects = navigationTab === 'projects' || !!onProjectDirectory
  useEffect(() => {
    if (showProjects) setProjectsVisited(true)
  }, [showProjects])
  const [query, setQuery] = useState<string | null>(null)
  const list = useAssistantList(
    `${state.config.apiUrl}:${state.profile?.user.id}:${state.profile?.organizationId}`,
    bots.map((bot) => bot.id).join(','),
    notice
  )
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
  const rows = assistantRows(bots, list.sidebar, list.activities, query ?? '')
  const bosiNavigation = bosi && (!bosi.initialized || !bosi.bot)
  const bosiVisible =
    !!bosiNavigation &&
    `${bosi.bot?.name ?? 'Bosi'} ${bosi.bot?.description ?? ''}`
      .toLocaleLowerCase()
      .includes((query ?? '').toLocaleLowerCase())
  const assistantCount = bots.length + (bosiNavigation && !bots.some((bot) => bot.id === bosi.bot?.id) ? 1 : 0)
  const groups = assistantSections(
    rows.filter((row) => !bosiNavigation || row.bot.id !== bosi?.bot?.id),
    list.sidebar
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
      if (action === 'sharing') {
        await onSharing(row.bot.assistantId || row.bot.id)
        return
      }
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
  const sections = groups.filter((group) => group.kind !== 'pinned')
  const profile = state.profile!
  const isMac = window.xpertDesktop?.platform === 'darwin'
  useEffect(() => {
    window.xpertDesktop?.setSidebarCollapsed?.(collapsed)
  }, [collapsed])
  useEffect(() => () => window.xpertDesktop?.setSidebarCollapsed?.(false), [])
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
            aria-label={t('Search digital experts')}
            title={t('Search digital experts')}
            onClick={() => {
              setCollapsed(false)
              setQuery(query ?? '')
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
                onClick={onRefresh}
              >
                <RefreshCw />
              </Button>
            )}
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
                  {group.rows.map((row) => renderRow(row, 'compact'))}
                </section>
              ))}
          </SidebarScrollArea>
          <Button
            size="icon"
            variant="ghost"
            className="size-12"
            aria-label={t('Discover & add')}
            title={t('Discover & add')}
            onClick={onBrowse}
          >
            <Plus />
          </Button>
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
            onApplications={onApplications}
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
            className="grid w-full grid-cols-3 gap-0.5 rounded-lg bg-muted p-0.5"
          >
            {tabs.map((tab, index) => {
              const Icon = tab === 'experts' ? UserRound : tab === 'groups' ? Users : Folder
              const label = t(tab === 'experts' ? 'Experts' : tab === 'groups' ? 'Groups' : 'Projects')
              return (
                <Button
                  key={tab}
                  role="tab"
                  id={`navigation-${tab}`}
                  aria-selected={navigationTab === tab}
                  tabIndex={navigationTab === tab ? 0 : -1}
                  onKeyDown={(event) => {
                    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
                    event.preventDefault()
                    const step = event.key === 'ArrowLeft' ? -1 : 1
                    const next =
                      event.key === 'Home'
                        ? 'experts'
                        : event.key === 'End'
                          ? 'projects'
                          : tabs[(index + step + tabs.length) % tabs.length]
                    onNavigationTab(next)
                    document.getElementById(`navigation-${next}`)?.focus()
                  }}
                  aria-controls={`directory-${tab}`}
                  variant="ghost"
                  title={label}
                  className={`h-(--desktop-control-size) min-w-0 gap-1.5 px-1 ${navigationTab === tab ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground'}`}
                  onClick={() => onNavigationTab(tab)}
                >
                  <Icon className="hidden size-4 shrink-0 @min-[19rem]/sidebar:block" />
                  <span className="truncate">{label}</span>
                </Button>
              )
            })}
          </div>
        </div>
        <div
          role={collapsed ? undefined : 'tabpanel'}
          id="directory-groups"
          aria-labelledby="navigation-groups"
          className={navigationTab === 'groups' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}
          inert={navigationTab !== 'groups'}
        >
          <GroupDirectory
            list={groupList}
            selected={selectedGroup}
            revealRevision={groupRevision}
            compact={collapsed}
            onExpand={() => setCollapsed(false)}
            onSelect={onSelectGroup}
            onCreate={onCreateGroup}
          />
        </div>
        <div
          role={collapsed ? undefined : 'tabpanel'}
          id="directory-projects"
          aria-labelledby="navigation-projects"
          className={navigationTab === 'projects' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}
          inert={navigationTab !== 'projects'}
        >
          {(projectsVisited || showProjects) && (
            <ProjectDirectory
              key={profile.organizationId}
              organizationId={profile.organizationId}
              compact={collapsed}
              selected={selectedProject}
              onLoaded={onProjectDirectory}
              onSelect={(project, assistantId) => onSelectProject?.(project, assistantId)}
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
          <DirectoryToolbar
            count={assistantCount}
            label={t('Experts')}
            searchLabel={t('Search digital experts')}
            query={query}
            onQuery={setQuery}
            pending={pending}
            onRefresh={onRefresh}
            addLabel={t('Discover & add')}
            onAdd={onBrowse}
          >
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
          </DirectoryToolbar>
          <SidebarScrollArea
            kind="assistants"
            label={t('Experts')}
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
                <Button variant="outline" size="sm" className="mt-3" onClick={onRefresh}>
                  {t('Retry')}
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
                  {pinned.map((row) => renderRow(row, 'pinned'))}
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
                    <div className="space-y-[var(--desktop-row-gap)]">{section.rows.map((row) => renderRow(row))}</div>
                  </section>
                )
            )}
            {!pending && !error && !bosiVisible && !groups.some((group) => group.rows.length) && (
              <p className="px-3 py-6 text-sm leading-6 text-muted-foreground">
                {query
                  ? t('No matching results')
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
        onUsage={onUsage}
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

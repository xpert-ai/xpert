import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { OpenConversationAction, ProjectDirectoryItem } from '@xpert-ai/contracts'
import { Button, Tabs, TabsContent, TabsHeader, TabsList, TabsTrigger } from '@xpert-ai/shadcn-ui'
import {
  Activity,
  ArrowLeft,
  ArrowUpRight,
  CheckSquare,
  Folder,
  LayoutDashboard,
  MessageSquare,
  RefreshCw,
  Settings2,
  Users
} from '@/icons/hugeicons'
import { invoke } from '../host'
import { t } from '../i18n'
import { BotAvatar } from '../avatar/BotAvatar'
import { ProjectWorkbenchView } from './ProjectWorkbenchView'
import type { ProjectViewNavigation } from './project-view-types'
import type { WorkbenchNavigation, WorkbenchOpenOptions } from '../workbench-entry'
import { ProjectConversations } from './ProjectConversations'
import { ProjectLibrary } from './ProjectLibrary'
import type { ProjectLeaveGuard } from './content-bridge'
import { ProjectAssistantPopover } from './ProjectAssistantPopover'
import type { Bot, ProjectPosition } from '../types'
import { dateLabel, Empty, ResourceState, Status, useProjectResource } from './project-ui'
import type { ProjectPageData, ProjectScope } from './project-types'
import { projectTypeTitle } from './project-groups'

const tabs = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'tasks', label: 'Tasks', icon: CheckSquare },
  { id: 'conversations', label: 'Conversations', icon: MessageSquare },
  { id: 'library', label: 'Library', icon: Folder },
  { id: 'settings', label: 'Configuration', icon: Settings2 }
]
export function NativeProjectPage({
  scope,
  project,
  active,
  error,
  busy,
  leaveGuard,
  onExpert,
  onConversation,
  onOpenWorkbench,
  position,
  onPosition,
  renderAssistantChat
}: {
  position?: ProjectPosition
  onPosition?: (patch: Partial<Omit<ProjectPosition, 'id'>>) => void
  scope: ProjectScope
  project: ProjectDirectoryItem
  active: boolean
  error: string
  busy: boolean
  leaveGuard?: ProjectLeaveGuard
  onExpert: (id: string) => void
  onConversation: (id: string, executionId?: string) => void
  onOpenWorkbench: (
    target: WorkbenchNavigation,
    conversation?: OpenConversationAction,
    options?: WorkbenchOpenOptions
  ) => Promise<boolean>
  renderAssistantChat: (bot: Bot) => ReactNode
}) {
  const [detail, setDetail] = useState<Extract<ProjectViewNavigation, { target: 'view' }> | null>(null)
  const navigateView = (target: ProjectViewNavigation) => {
    if (target.target === 'conversation') onConversation(target.conversationId, target.executionId)
    else if (target.target === 'external') window.open(target.url, '_blank', 'noopener,noreferrer')
    else if (target.target === 'workbench') void onOpenWorkbench(target.navigation, undefined, { layout: 'maximized' })
    else setDetail(target)
  }
  const [tab, setTab] = useState(() => tabs.find((item) => item.id === position?.tab)?.id ?? 'overview')
  const [visited, setVisited] = useState(() => new Set([tab]))
  const [savedAssistant, setSavedAssistant] = useState<{ page: ProjectPageData; id: string | null } | null>(null)
  const [revision, setRevision] = useState(0)
  // Refresh facts on returning from an Assistant; mounted tabs keep their local navigation and drafts.
  const wasActive = useRef(active)
  useEffect(() => {
    if (active && !wasActive.current) setRevision((value) => value + 1)
    wasActive.current = active
  }, [active])
  const resource = useProjectResource(() => invoke('projectPage', scope), `${scope.projectId}:${revision}`, true)
  const data = resource.data
  const name = data?.project.name || project.name
  const typeTitle = projectTypeTitle(project) || t('Unclassified')
  const actionsBlocked = busy || Boolean(resource.error)
  const localGuard = useRef<ProjectLeaveGuard['current']>(null)
  const guard = leaveGuard ?? localGuard
  const selectTab = async (value: string) => {
    if (tab === 'library' && value !== tab && guard.current && !(await guard.current())) return
    setTab(value)
    onPosition?.({ tab: value })
    setVisited((visited) => new Set([...visited, value]))
  }
  return (
    <section aria-label={t('Project page')} className="relative flex min-h-0 flex-1 flex-col bg-background">
      <header className="window-drag flex min-h-16 shrink-0 flex-wrap items-center gap-3 border-b px-5 py-3">
        <span
          aria-hidden="true"
          className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"
        >
          <Folder className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs text-muted-foreground" title={typeTitle}>
            {typeTitle}
          </p>
          <h1 className="truncate text-base font-semibold" title={name}>
            {name}
          </h1>
        </div>
        {data && <Status value={data.project.status} />}
        <Button
          variant="ghost"
          size="icon"
          disabled={resource.loading}
          aria-label={t('Refresh project')}
          onClick={() => setRevision((value) => value + 1)}
        >
          <RefreshCw className={`size-4 ${resource.loading ? 'animate-spin' : ''}`} />
        </Button>
        {data && (
          <ProjectAssistantPopover
            key={`${scope.organizationId}:${scope.projectId}`}
            scope={scope}
            active={active}
            disabled={actionsBlocked}
            assistantId={savedAssistant?.page === data ? savedAssistant.id : data.defaultAssistantId}
            experts={data.experts}
            canUse={data.access.capabilities.canUse}
            canChoose={data.access.capabilities.canManage}
            onSelect={async (assistantId) => {
              const saved = await invoke('setProjectDefaultAssistant', { ...scope, assistantId })
              setSavedAssistant({ page: data, id: saved.assistantId })
              resource.refresh()
            }}
            renderChat={renderAssistantChat}
          />
        )}
      </header>
      {error && (
        <p role="alert" className="border-b px-5 py-3 text-sm text-destructive">
          {error}
        </p>
      )}
      <Tabs value={tab} onValueChange={selectTab} className="min-h-0 flex-1 gap-0">
        <TabsHeader className="overflow-x-auto px-6">
          <TabsList variant="line" aria-label={t('Project navigation')}>
            {tabs.map(({ id, label, icon: Icon }) => (
              <TabsTrigger key={id} value={id} className="gap-2 px-3">
                <Icon className="size-4" />
                {t(label)}
              </TabsTrigger>
            ))}
          </TabsList>
        </TabsHeader>
        <div
          className={
            tab === 'tasks' || tab === 'settings' || tab === 'library'
              ? 'min-h-0 flex-1 overflow-hidden'
              : 'min-h-0 flex-1 overflow-y-auto px-6 py-6'
          }
        >
          <ResourceState {...resource} />
          {data && (
            <>
              <TabsContent value="overview" className="m-0 space-y-7">
                <div>
                  <h2 className="text-xl font-semibold">{t('Project overview')}</h2>
                  <p className="mt-2 max-w-3xl whitespace-pre-wrap text-sm leading-6 text-muted-foreground">
                    {data.project.description || t('View progress and collaborate with project experts.')}
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                  {[
                    {
                      label: 'Tasks',
                      value: data.taskTotal,
                      target: 'tasks',
                      icon: CheckSquare,
                      surface: 'border-info/20',
                      tone: 'bg-info/10 text-info'
                    },
                    {
                      label: 'Project experts',
                      value: data.experts.length,
                      icon: Users,
                      surface: 'border-primary/20',
                      tone: 'bg-primary/10 text-primary'
                    },
                    {
                      label: 'Project conversations',
                      value: data.conversationTotal,
                      target: 'conversations',
                      icon: MessageSquare,
                      surface: 'border-chart-1/20',
                      tone: 'bg-chart-1/10 text-chart-1'
                    },
                    {
                      label: 'Automations',
                      value: data.automationTotal,
                      icon: Activity,
                      surface: 'border-chart-5/20',
                      tone: 'bg-chart-5/10 text-chart-5'
                    }
                  ].map(({ label, value, target, icon: Icon, surface, tone }) => (
                    <div key={label} className={`rounded-xl border p-4 ${surface}`}>
                      <div className="flex items-center justify-between gap-2 text-sm text-foreground/80">
                        <span>{t(label)}</span>
                        <span className={`-my-1 flex size-7 shrink-0 items-center justify-center rounded-lg ${tone}`}>
                          <Icon className="size-4" aria-hidden="true" />
                        </span>
                      </div>
                      <p className="mt-3 text-3xl font-semibold tabular-nums">{value}</p>
                      {target && (
                        <button
                          className="mt-3 flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                          onClick={() => selectTab(target)}
                        >
                          {t('View details')}
                          <ArrowUpRight className="size-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                <section>
                  <div className="mb-4 flex items-center justify-between gap-3">
                    <h3 className="font-medium">{t('Project experts')}</h3>
                    <span className="text-xs text-muted-foreground">
                      {t('Operate project tasks through conversation')}
                    </span>
                  </div>
                  <Experts data={data} busy={actionsBlocked} onExpert={onExpert} />
                </section>
                <section>
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="font-medium">{t('Recent activity')}</h3>
                    <Activity className="size-4 text-muted-foreground" />
                  </div>
                  <div className="divide-y rounded-xl border px-4">
                    {data.activities.length ? (
                      data.activities.map((item) => (
                        <div key={item.id} className="flex gap-4 py-3 text-sm">
                          <span className="min-w-0 flex-1 break-words">{item.summary}</span>
                          <time className="shrink-0 text-xs text-muted-foreground">{dateLabel(item.createdAt)}</time>
                        </div>
                      ))
                    ) : (
                      <Empty>{t('No project activity yet.')}</Empty>
                    )}
                  </div>
                </section>
              </TabsContent>
              {visited.has('tasks') && (
                <TabsContent value="tasks" forceMount className="m-0 h-full min-h-0 data-[state=inactive]:hidden">
                  <ProjectWorkbenchView
                    scope={scope}
                    viewKey="platform.project-tasks__timeline"
                    initialTab={position?.tasks}
                    onTab={(value) => onPosition?.({ tasks: value })}
                    active={active && tab === 'tasks' && !detail && !resource.error}
                    onNavigate={navigateView}
                  />
                </TabsContent>
              )}
              {visited.has('conversations') && (
                <TabsContent value="conversations" forceMount className="m-0 data-[state=inactive]:hidden">
                  <ProjectConversations
                    scope={scope}
                    experts={data.experts}
                    revision={revision}
                    busy={actionsBlocked}
                    canUse={data.access.capabilities.canUse}
                    onOpen={onConversation}
                  />
                </TabsContent>
              )}
              {visited.has('library') && (
                <TabsContent value="library" forceMount className="m-0 h-full min-h-0 data-[state=inactive]:hidden">
                  <ProjectLibrary
                    scope={scope}
                    guard={guard}
                    active={active && tab === 'library' && !detail && !resource.error}
                  />
                </TabsContent>
              )}
              {visited.has('settings') && (
                <TabsContent value="settings" forceMount className="m-0 h-full min-h-0 data-[state=inactive]:hidden">
                  <ProjectWorkbenchView
                    scope={scope}
                    viewKey="platform.project-configuration__configuration"
                    initialTab={position?.settings}
                    onTab={(value) => onPosition?.({ settings: value })}
                    active={active && tab === 'settings' && !detail && !resource.error}
                    onNavigate={navigateView}
                  />
                </TabsContent>
              )}
            </>
          )}
        </div>
      </Tabs>
      {detail && (
        <section className="absolute inset-0 z-10 flex min-h-0 flex-col bg-background" aria-label={t('View details')}>
          <header className="flex min-h-14 shrink-0 items-center gap-3 border-b px-4">
            <Button variant="ghost" size="sm" onClick={() => setDetail(null)}>
              <ArrowLeft className="size-4" />
              {t('Back to project')}
            </Button>
            <span className="truncate text-sm text-muted-foreground">{name}</span>
          </header>
          <div className="min-h-0 flex-1">
            <ProjectWorkbenchView
              key={JSON.stringify(detail)}
              scope={scope}
              viewKey={detail.viewKey}
              query={detail}
              active={active}
              onNavigate={navigateView}
            />
          </div>
        </section>
      )}
    </section>
  )
}
function Experts({ data, busy, onExpert }: { data: ProjectPageData; busy: boolean; onExpert: (id: string) => void }) {
  if (!data.experts.length) return <Empty>{t('No experts are bound to this project.')}</Empty>
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      {data.experts.map((expert) => (
        <button
          key={expert.id}
          disabled={!data.access.capabilities.canUse || busy}
          onClick={() => onExpert(expert.id)}
          className="group flex min-w-0 items-center gap-3 rounded-xl border p-4 text-left transition-colors hover:bg-accent focus-visible:outline-ring disabled:opacity-50"
        >
          <BotAvatar bot={expert} size="compact" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{expert.name}</span>
            <span className="mt-1 block truncate text-xs text-muted-foreground">
              {expert.description || t('Start a project conversation')}
            </span>
          </span>
          <MessageSquare className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground" />
        </button>
      ))}
    </div>
  )
}

import { ArrowLeft } from '@/icons/hugeicons'
import { Button } from '@xpert-ai/shadcn-ui'
import { t } from '../i18n'
import { ChatPanel } from '../ChatPanel'
import { NativeProjectPage } from './NativeProjectPage'
import type { OpenConversationAction } from '@xpert-ai/contracts'
import type { WorkbenchNavigation, WorkbenchOpenOptions } from '../workbench-entry'
import type { AppState, ProjectPosition } from '../types'
import type { useProjectNavigation } from './useProjectNavigation'

type Navigation = ReturnType<typeof useProjectNavigation>
export function ProjectWorkspace({
  navigation,
  state,
  dark,
  position,
  onPosition,
  onOpenWorkbench,
  onOpenConversation
}: {
  position?: ProjectPosition
  onPosition?: (patch: Partial<Omit<ProjectPosition, 'id'>>) => void
  navigation: Navigation
  state: AppState
  dark: boolean
  onOpenWorkbench: (
    target: WorkbenchNavigation,
    conversation?: OpenConversationAction,
    options?: WorkbenchOpenOptions
  ) => Promise<boolean>
  onOpenConversation: (action: OpenConversationAction) => void
}) {
  const project = navigation.current!.project
  const organizationId = state.profile!.organizationId!
  const context = {
    projectId: project.id,
    projectName: project.name,
    organizationId,
    conversationId: navigation.current?.conversationId,
    executionId: navigation.current?.executionId
  }
  const chat = navigation.current?.chat && navigation.current.bot
  return (
    <main className={navigation.active ? 'relative flex min-w-0 flex-1 flex-col' : 'hidden'} inert={!navigation.active}>
      <div className={chat ? 'hidden' : 'flex min-h-0 flex-1 flex-col'} inert={!!chat}>
        <NativeProjectPage
          scope={{ projectId: project.id, organizationId }}
          project={project}
          position={position}
          onPosition={onPosition}
          active={navigation.active && !chat}
          leaveGuard={navigation.leaveGuard}
          error={navigation.error}
          busy={navigation.busy}
          onExpert={(id) => void navigation.expert(id)}
          onConversation={(id, executionId) => void navigation.expert('', id, executionId)}
          onOpenWorkbench={onOpenWorkbench}
          renderAssistantChat={(bot) => (
            <ChatPanel
              key={`${project.id}:${bot.id}`}
              bot={bot}
              embedded
              projectContext={{ projectId: project.id, projectName: project.name, organizationId }}
              config={state.config}
              dark={dark}
              initialThread={null}
              organizationId={organizationId}
              preferencesKey={state.profile!.user.id}
              onConversationRead={() => {}}
              onOpenConversation={onOpenConversation}
              onOpenWorkbench={onOpenWorkbench}
              onAppearanceSaved={async () => {}}
            />
          )}
        />
      </div>
      {navigation.current?.bot && (
        <div className={chat ? 'flex min-h-0 flex-1 flex-col' : 'hidden'} inert={!chat}>
          <header className="window-drag flex min-h-12 shrink-0 items-center gap-3 border-b px-4">
            <Button variant="ghost" size="sm" onClick={navigation.page}>
              <ArrowLeft className="size-4" />
              {t('Back to project')}
            </Button>
            <span className="truncate text-sm text-muted-foreground">{project.name}</span>
            <span className="text-muted-foreground">/</span>
            <span className="truncate text-sm font-medium">{navigation.current.bot.name}</span>
          </header>
          <ChatPanel
            key={`${project.id}:${navigation.current.bot.id}:${navigation.current.threadId ?? 'new'}:${navigation.current.executionId ?? ''}`}
            bot={navigation.current.bot}
            projectContext={context}
            onSessionChange={(session) => navigation.trackThread(session.threadId)}
            config={state.config}
            dark={dark}
            initialThread={navigation.current.threadId || null}
            organizationId={organizationId}
            preferencesKey={state.profile!.user.id}
            onConversationRead={() => {}}
            onOpenConversation={onOpenConversation}
            onOpenWorkbench={onOpenWorkbench}
            onAppearanceSaved={async () => {}}
          />
        </div>
      )}
    </main>
  )
}

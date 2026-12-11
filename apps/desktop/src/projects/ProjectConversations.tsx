import { useState } from 'react'
import { Input } from '@xpert-ai/shadcn-ui'
import { MessageSquare, Search } from '@/icons/hugeicons'
import { invoke } from '../host'
import { t } from '../i18n'
import type { Bot } from '../types'
import type { ProjectScope } from './project-types'
import { dateLabel, Empty, ResourceState, useProjectResource } from './project-ui'

export function ProjectConversations({
  scope,
  experts,
  revision,
  canUse,
  busy,
  onOpen
}: {
  scope: ProjectScope
  experts: Bot[]
  revision: number
  canUse: boolean
  busy: boolean
  onOpen: (id: string) => void
}) {
  const resource = useProjectResource(() => invoke('projectConversations', scope), `${scope.projectId}:${revision}`)
  const [query, setQuery] = useState('')
  const items = resource.data?.filter((item) =>
    (item.title || '').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
  )
  return (
    <section className="space-y-4">
      <h2 className="text-lg font-semibold">{t('Project conversations')}</h2>
      <div className="relative">
        <Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
        <Input
          aria-label={t('Search project conversations')}
          placeholder={t('Search project conversations')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="pl-9"
        />
      </div>
      <ResourceState {...resource} />
      {items && (
        <div className="divide-y rounded-xl border">
          {items.length ? (
            items.map((item) => {
              const expert = experts.find((expert) => expert.id === item.xpertId)
              return (
                <button
                  key={item.id}
                  className="flex w-full items-center gap-3 p-4 text-left hover:bg-accent focus-visible:outline-ring disabled:opacity-50"
                  disabled={!canUse || busy || !expert || !item.threadId}
                  onClick={() => onOpen(item.id)}
                >
                  <MessageSquare className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {item.title || t('Untitled conversation')}
                    </span>
                    <span className="mt-1 block text-xs text-muted-foreground">
                      {expert?.name || t('Expert unavailable')}
                    </span>
                  </span>
                  <time className="shrink-0 text-xs text-muted-foreground">{dateLabel(item.updatedAt)}</time>
                </button>
              )
            })
          ) : (
            <Empty>{t('No project conversations found.')}</Empty>
          )}
        </div>
      )}
    </section>
  )
}

import { useEffect, useRef, useState } from 'react'
import {
  Button,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem
} from '@xpert-ai/shadcn-ui'
import { ChevronDown, LoaderCircle, Plus, RefreshCw, Search, Users } from '@/icons/hugeicons'
import { DirectoryToolbar } from '../DirectoryToolbar'
import { SidebarScrollArea } from '../SidebarScrollArea'
import { groupRows } from '../conversation-list-model'
import { t } from '../i18n'
import { GroupItem } from './GroupItem'
import { GroupMembershipNotice } from './GroupMembershipNotice'
import type { GroupSummary } from './types'
import type { useGroupList } from './useGroupList'

export function GroupDirectory({
  list,
  selected,
  revealRevision,
  compact,
  onExpand,
  onSelect,
  onCreate
}: {
  list: ReturnType<typeof useGroupList>
  selected: string | null
  revealRevision: number
  compact: boolean
  onExpand: () => void
  onSelect: (id: string) => void
  onCreate: () => void
}) {
  const [archived, setArchived] = useState(false)
  const [query, setQuery] = useState<string | null>(null)
  const revealed = useRef(0)
  const viewport = useRef<HTMLElement>(null)
  // Only an explicit navigation should override the user's filters, never a background poll.
  useEffect(() => {
    if (revealed.current === revealRevision || !selected) return
    const target = list.items.find((group) => group.id === selected)
    if (!target) return
    revealed.current = revealRevision
    setArchived(target.archived)
    setQuery(null)
  }, [revealRevision, selected, list.items])
  const { pinned, recent } = groupRows(list.items, archived, query ?? '')
  const count = pinned.length + recent.length
  const label = archived ? t('Archived groups') : t('All group chats')
  const render = (group: GroupSummary, mode: 'list' | 'pinned' | 'compact') => (
    <GroupItem
      key={group.id}
      group={group}
      mode={mode}
      selected={selected}
      onSelect={onSelect}
      onChange={list.change}
    />
  )
  const empty = query?.trim() ? t('No matching results') : archived ? t('No archived groups') : t('No groups yet')
  return (
    <>
      {compact ? (
        <Button
          size="icon"
          variant="ghost"
          className="mb-2 size-12 self-center text-muted-foreground"
          aria-label={t('Search group chats')}
          title={t('Search group chats')}
          onClick={() => {
            setQuery(query ?? '')
            onExpand()
          }}
        >
          <Search className="size-5" />
        </Button>
      ) : (
        <DirectoryToolbar
          count={count}
          label={label}
          searchLabel={t('Search group chats')}
          query={query}
          onQuery={setQuery}
          pending={list.loading}
          onRefresh={list.reload}
          addLabel={t('New group')}
          onAdd={onCreate}
        >
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                className="h-(--desktop-control-size) min-w-0 flex-1 gap-1.5 px-2 font-normal text-muted-foreground"
                title={label}
              >
                <span className="flex-1 truncate text-left">{label}</span>
                <ChevronDown className="size-3.5 shrink-0" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-44">
              <DropdownMenuRadioGroup
                value={archived ? 'archived' : 'active'}
                onValueChange={(value) => {
                  setArchived(value === 'archived')
                  if (viewport.current) viewport.current.scrollTop = 0
                }}
              >
                <DropdownMenuRadioItem value="active">{t('All group chats')}</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="archived">{t('Archived groups')}</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </DirectoryToolbar>
      )}
      <SidebarScrollArea
        kind="groups"
        label={t('Group chats')}
        viewportRef={viewport}
        className={
          compact ? 'flex flex-col items-center gap-1 px-1 py-1' : 'space-y-[var(--desktop-row-gap)] px-3 pb-2'
        }
      >
        {list.membershipRequired && <GroupMembershipNotice compact={compact} onRefresh={list.reload} />}
        {list.error && (
          <div role="alert" className="px-2 py-2 text-xs text-destructive">
            {!compact && list.error}
            <Button variant="ghost" size="sm" title={list.error} aria-label={t('Retry')} onClick={list.reload}>
              {compact ? <RefreshCw /> : t('Retry')}
            </Button>
          </div>
        )}
        {!count && !list.membershipRequired && !list.error && (
          <div role="status" className="flex flex-col items-center gap-2 px-1 py-6 text-sm text-muted-foreground">
            {list.loading ? (
              <LoaderCircle className="size-5 animate-spin" aria-label={t('Loading…')} />
            ) : (
              <>
                <Users className="size-5" aria-label={empty} />
                {!compact && empty}
              </>
            )}
          </div>
        )}
        {pinned.length > 0 && (
          <section
            aria-label={t('Pinned conversations')}
            className={
              compact
                ? 'flex flex-col gap-1 border-b pb-1'
                : 'mb-3 grid grid-cols-[repeat(auto-fill,minmax(84px,1fr))] gap-1 border-b pb-3'
            }
          >
            {pinned.map((row) => render(row, compact ? 'compact' : 'pinned'))}
          </section>
        )}
        {recent.map((row) => render(row, compact ? 'compact' : 'list'))}
      </SidebarScrollArea>
      {compact && (
        <Button
          size="icon"
          variant="ghost"
          className="size-12 self-center"
          aria-label={t('New group')}
          title={t('New group')}
          onClick={onCreate}
        >
          <Plus />
        </Button>
      )}
    </>
  )
}

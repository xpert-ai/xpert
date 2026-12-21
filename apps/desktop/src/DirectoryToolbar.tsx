import { useRef, type ReactNode } from 'react'
import { Button, Input } from '@xpert-ai/shadcn-ui'
import { Plus, RefreshCw, Search, X } from '@/icons/hugeicons'
import { t } from './i18n'

export function DirectoryToolbar({
  children,
  count,
  label,
  searchLabel,
  query,
  onQuery,
  pending,
  onRefresh,
  addLabel,
  onAdd
}: {
  children: ReactNode
  count: number
  label: string
  searchLabel: string
  query: string | null
  onQuery: (value: string | null) => void
  pending: boolean
  onRefresh: () => void
  addLabel: string
  onAdd: () => void
}) {
  const searchButton = useRef<HTMLButtonElement>(null)
  const searching = query !== null
  const close = () => {
    onQuery(null)
    searchButton.current?.focus()
  }
  return (
    <div className="flex shrink-0 items-center gap-1 px-4 pb-(--desktop-navigation-gap)">
      {searching ? (
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            autoFocus
            aria-label={searchLabel}
            placeholder={searchLabel}
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') close()
            }}
            className="h-(--desktop-control-size) bg-background/60 pl-8 shadow-none"
          />
        </div>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-1">
          {children}
          <span
            className="hidden shrink-0 text-xs tabular-nums text-muted-foreground @min-[18rem]/sidebar:inline"
            aria-label={`${label} ${count}`}
            title={`${label} ${count}`}
          >
            {count}
          </span>
        </div>
      )}
      <Button
        ref={searchButton}
        size="icon"
        variant="ghost"
        className="size-(--desktop-control-size) shrink-0 text-muted-foreground"
        aria-label={searching ? t('Close search') : searchLabel}
        title={searching ? t('Close search') : searchLabel}
        aria-expanded={searching}
        onClick={() => (searching ? close() : onQuery(''))}
      >
        {searching ? <X className="size-[18px]" /> : <Search className="size-[18px]" />}
      </Button>
      {!searching && (
        <>
          <Button
            size="icon"
            variant="ghost"
            className="size-(--desktop-control-size) shrink-0 text-muted-foreground"
            aria-label={t('Refresh')}
            title={t('Refresh')}
            disabled={pending}
            onClick={onRefresh}
          >
            <RefreshCw className={pending ? 'animate-spin' : ''} />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="size-(--desktop-control-size) shrink-0"
            aria-label={addLabel}
            title={addLabel}
            onClick={onAdd}
          >
            <Plus />
          </Button>
        </>
      )}
    </div>
  )
}

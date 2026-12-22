import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ProjectDirectoryItem } from '@xpert-ai/contracts'
import { Button, Input } from '@xpert-ai/shadcn-ui'
import { ChevronDown, ChevronRight, Folder, LoaderCircle, Plus, RefreshCw, Search } from '@/icons/hugeicons'
import { invoke } from '../host'
import { SidebarScrollArea } from '../SidebarScrollArea'
import { t } from '../i18n'
import { projectGroups } from './project-groups'
import { ProjectDirectorySettings } from './ProjectDirectorySettings'
import { ProjectAvatarButton, ProjectDirectoryRow } from './ProjectDirectoryRow'
import { ProjectCreationContext } from './ProjectCreationContext'
import { CreateProjectDialog } from './CreateProjectDialog'
import {
  moveDirectoryProject,
  sortDirectoryProjects,
  type ProjectDirectoryPreferences
} from './project-directory-model'
import { useProjectDirectoryPreferences } from './useProjectDirectoryPreferences'

export function ProjectDirectory({
  organizationId,
  compact = false,
  onLoaded,
  selected,
  onSelect
}: {
  organizationId: string | null
  compact?: boolean
  onLoaded?: (items: ProjectDirectoryItem[]) => void
  selected?: string
  onSelect: (project: ProjectDirectoryItem, assistantId?: string) => void
}) {
  const externalRevision = useContext(ProjectCreationContext).revision
  const loaded = useRef(onLoaded)
  loaded.current = onLoaded
  const [items, setItems] = useState<ProjectDirectoryItem[]>([])
  const [search, setSearch] = useState('')
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [creating, setCreating] = useState(false)
  const [dragging, setDragging] = useState<string | null>(null)
  const scrollContainer = useRef<HTMLElement>(null)
  const focusPin = useRef<string | null>(null)
  const preferences = useProjectDirectoryPreferences(organizationId)
  useEffect(() => {
    if (preferences.busy || !focusPin.current) return
    const button = [...(scrollContainer.current?.querySelectorAll<HTMLButtonElement>('[data-project-pin]') ?? [])].find(
      (button) => button.dataset.projectPin === focusPin.current
    )
    button?.focus()
    focusPin.current = null
  }, [preferences.value, preferences.busy])
  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    if (!organizationId) {
      setItems([])
      setLoading(false)
      return
    }
    void invoke('projectDirectory', { organizationId })
      .then((value) => {
        if (active) {
          setItems(value)
          loaded.current?.(value)
        }
      })
      .catch((error: Error) => {
        if (active) setError(error.message)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [organizationId, revision, externalRevision])
  const ordered = useMemo(() => sortDirectoryProjects(items, preferences.value), [items, preferences.value])
  const groups = useMemo(() => {
    const query = search.trim().toLocaleLowerCase()
    const matches = ordered.filter((item) =>
      `${item.name} ${item.description ?? ''}`.toLocaleLowerCase().includes(query)
    )
    const pinnedIds = new Set(preferences.value.pinned)
    const pinned = matches.filter((item) => pinnedIds.has(item.id))
    const remaining = matches.filter((item) => !pinnedIds.has(item.id))
    const groups =
      preferences.value.display === 'grouped'
        ? projectGroups(remaining, '')
        : remaining.length
          ? [{ key: 'merged', title: '', application: '', items: remaining }]
          : []
    return pinned.length
      ? [{ key: 'pinned', title: t('Pinned projects'), application: '', items: pinned }, ...groups]
      : groups
  }, [ordered, search, preferences.value])
  useEffect(() => {
    const container = scrollContainer.current
    const current = container?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!compact || !container || !current) return
    const bottom = current.offsetTop + current.offsetHeight
    if (current.offsetTop < container.scrollTop) container.scrollTop = current.offsetTop
    else if (bottom > container.scrollTop + container.clientHeight)
      container.scrollTop = bottom - container.clientHeight
  }, [compact, groups, selected])
  const emptyMessage = search ? t('No matching projects.') : t('No accessible projects in this organization.')
  if (compact) {
    return (
      <SidebarScrollArea
        kind="projects"
        label={t('Projects')}
        viewportRef={scrollContainer}
        className="flex flex-col items-center gap-1 px-1 py-1"
      >
        {loading && (
          <span
            role="status"
            aria-label={t('Loading projects…')}
            className="flex size-12 shrink-0 items-center justify-center"
          >
            <LoaderCircle className="size-5 animate-spin text-muted-foreground" />
          </span>
        )}
        {error ? (
          <Button
            size="icon"
            variant="ghost"
            className="size-12 shrink-0"
            aria-label={t('Refresh projects')}
            title={error}
            onClick={() => setRevision((value) => value + 1)}
          >
            <RefreshCw />
          </Button>
        ) : (
          groups.flatMap((group) =>
            group.items.map((project) => (
              <ProjectAvatarButton
                key={project.id}
                project={project}
                selected={selected === project.id}
                onSelect={onSelect}
              />
            ))
          )
        )}
        {!loading && !error && !groups.length && (
          <span role="status" aria-label={emptyMessage} title={emptyMessage} className="p-3 text-muted-foreground">
            <Folder className="size-5" />
          </span>
        )}
      </SidebarScrollArea>
    )
  }
  const changePreferences = (next: ProjectDirectoryPreferences) => {
    if (next.sort === 'manual' && !next.order.length) next = { ...next, order: ordered.map((item) => item.id) }
    void preferences.save(next)
  }
  const manual = preferences.value.sort === 'manual' && !search.trim()
  const togglePin = (id: string) => {
    if (loading || preferences.busy || !preferences.ready) return
    focusPin.current = id
    setCollapsed((value) => {
      const next = new Set(value)
      // Keep the moved project visible when pinning or returning to its original type.
      next.delete('pinned')
      for (const group of projectGroups(
        items.filter((item) => item.id === id),
        ''
      ))
        next.delete(group.key)
      return next
    })
    changePreferences({
      ...preferences.value,
      pinned: preferences.value.pinned.includes(id)
        ? preferences.value.pinned.filter((item) => item !== id)
        : [...preferences.value.pinned, id]
    })
  }
  const move = (source: string, target: string, direction: 'before' | 'after' | 'up' | 'down') => {
    if (!manual || loading || preferences.busy || !preferences.ready) return
    const group = groups.find((group) => group.items.some((item) => item.id === source))
    if (!group?.items.some((item) => item.id === target)) return
    if (direction === 'up' || direction === 'down') {
      const index = group.items.findIndex((item) => item.id === source)
      const neighbor = group.items[index + (direction === 'up' ? -1 : 1)]
      if (!neighbor) return
      target = neighbor.id
    }
    const order = moveDirectoryProject(
      ordered.map((item) => item.id),
      source,
      target,
      direction === 'down' || direction === 'after'
    )
    changePreferences({ ...preferences.value, order })
  }
  return (
    <section className="flex min-h-0 flex-1 flex-col" aria-label={t('Projects')}>
      <div className="flex shrink-0 items-center gap-1 px-4 pb-(--desktop-navigation-gap)">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="h-(--desktop-control-size) bg-background/60 pl-8 shadow-none"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('Search projects')}
            aria-label={t('Search projects')}
          />
        </div>
        <Button
          size="icon"
          variant="ghost"
          className="size-(--desktop-control-size) shrink-0"
          disabled={loading}
          aria-label={t('Refresh projects')}
          onClick={() => setRevision((value) => value + 1)}
        >
          <RefreshCw className="size-4" />
        </Button>
        <ProjectDirectorySettings
          value={preferences.value}
          disabled={!preferences.ready || preferences.busy || loading}
          onChange={changePreferences}
        />
        <Button
          size="icon"
          variant="ghost"
          className="size-(--desktop-control-size) shrink-0"
          disabled={!organizationId || !preferences.ready || preferences.busy}
          aria-label={t('New project')}
          title={t('New project')}
          onClick={() => setCreating(true)}
        >
          <Plus className="size-4" />
        </Button>
      </div>
      <SidebarScrollArea kind="projects" label={t('Projects')} viewportRef={scrollContainer} className="px-3 pb-3">
        {preferences.error && (
          <div role="alert" className="px-2 py-1 text-sm text-destructive">
            {preferences.error}
            {!preferences.ready && (
              <Button variant="outline" className="mt-2" onClick={preferences.reload}>
                {t('Retry')}
              </Button>
            )}
          </div>
        )}
        {preferences.value.sort === 'manual' && search.trim() && (
          <p className="px-2 py-1 text-xs text-muted-foreground">{t('Clear search to reorder projects.')}</p>
        )}
        {loading && (
          <p role="status" className="flex items-center gap-2 px-2 py-5 text-sm text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" />
            {t('Loading projects…')}
          </p>
        )}
        {error && (
          <div role="alert" className="p-2 text-sm text-destructive">
            {error}
            <Button variant="outline" className="mt-2" onClick={() => setRevision((value) => value + 1)}>
              {t('Retry')}
            </Button>
          </div>
        )}
        {!loading && !error && groups.length === 0 && (
          <p className="px-2 py-6 text-sm text-muted-foreground">{emptyMessage}</p>
        )}
        {!error &&
          groups.map((group) => (
            <section key={group.key} className="mb-(--desktop-navigation-gap)">
              {(group.key === 'pinned' || preferences.value.display === 'grouped') && (
                <button
                  type="button"
                  className="flex min-h-(--desktop-control-size) w-full items-center gap-2 rounded-md px-2 text-left text-xs font-medium text-muted-foreground hover:bg-accent focus-visible:outline-ring"
                  aria-expanded={!collapsed.has(group.key)}
                  onClick={() =>
                    setCollapsed((value) => {
                      const next = new Set(value)
                      if (next.has(group.key)) next.delete(group.key)
                      else next.add(group.key)
                      return next
                    })
                  }
                >
                  {collapsed.has(group.key) ? (
                    <ChevronRight className="size-3.5" />
                  ) : (
                    <ChevronDown className="size-3.5" />
                  )}
                  <span className="min-w-0 truncate" title={group.application}>
                    {group.title || t('Unclassified')}
                  </span>
                  <span className="ml-auto">{group.items.length}</span>
                </button>
              )}
              {((preferences.value.display === 'merged' && group.key !== 'pinned') || !collapsed.has(group.key)) &&
                group.items.map((project) => (
                  <ProjectDirectoryRow
                    key={project.id}
                    project={project}
                    selected={selected === project.id}
                    pinned={preferences.value.pinned.includes(project.id)}
                    onPin={togglePin}
                    manual={manual}
                    busy={loading || preferences.busy || !preferences.ready}
                    dragging={group.items.some((item) => item.id === dragging) ? dragging : null}
                    onDrag={setDragging}
                    onMove={move}
                    onSelect={onSelect}
                  />
                ))}
            </section>
          ))}
      </SidebarScrollArea>
      {creating && organizationId && (
        <CreateProjectDialog
          key={organizationId}
          organizationId={organizationId}
          onClose={() => setCreating(false)}
          onCreated={(project, assistantId) => {
            setCreating(false)
            setSearch('')
            setCollapsed(new Set())
            setItems((items) => [project, ...items.filter((item) => item.id !== project.id)])
            if (preferences.value.sort === 'manual')
              changePreferences({
                ...preferences.value,
                order: [project.id, ...preferences.value.order.filter((id) => id !== project.id)]
              })
            setRevision((value) => value + 1)
            onSelect(project, assistantId)
          }}
        />
      )}
    </section>
  )
}

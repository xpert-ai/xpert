import type { ProjectDirectoryItem } from '@xpert-ai/contracts'
import { Folder, GripVertical, Pin } from '@/icons/hugeicons'
import { SidebarAvatar } from '../avatar/SidebarAvatar'
import { t } from '../i18n'
import { useProjectReorder } from './useProjectReorder'
import { ProjectPreview } from './ProjectPreview'

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

function projectMonogram(name: string) {
  const parts = graphemes.segment(name.trim())
  const first = parts.containing(0)?.segment ?? ''
  return (first + (parts.containing(first.length)?.segment ?? '')).trim().toLocaleUpperCase()
}

export function ProjectAvatarButton({
  project,
  selected,
  onSelect
}: {
  project: ProjectDirectoryItem
  selected: boolean
  onSelect: (project: ProjectDirectoryItem) => void
}) {
  return (
    <ProjectPreview project={project} disabled={false}>
      <button
        type="button"
        data-project-select={project.id}
        aria-label={project.status === 'archived' ? `${project.name} · ${t('Archived')}` : project.name}
        aria-current={selected ? 'page' : undefined}
        onClick={() => onSelect(project)}
        className="flex size-12 shrink-0 items-center justify-center rounded-xl transition-colors hover:bg-accent focus-visible:outline-ring aria-[current=page]:bg-primary/10"
      >
        <SidebarAvatar mode="compact" unread={false}>
          <span
            aria-hidden="true"
            className={`flex size-full items-center justify-center rounded-lg text-[34cqw] font-semibold transition-colors ${
              selected ? 'bg-primary text-primary-foreground' : 'bg-info/10 text-foreground'
            }`}
          >
            {projectMonogram(project.name)}
            <Folder className="absolute -right-0.5 -bottom-0.5 size-4 rounded-md bg-background p-0.5 text-foreground" />
          </span>
        </SidebarAvatar>
      </button>
    </ProjectPreview>
  )
}

export function ProjectDirectoryRow({
  project,
  selected,
  pinned,
  manual,
  busy,
  dragging,
  onDrag,
  onMove,
  onPin,
  onSelect
}: {
  project: ProjectDirectoryItem
  selected: boolean
  pinned: boolean
  manual: boolean
  busy: boolean
  dragging: string | null
  onDrag: (id: string | null) => void
  onMove: (source: string, target: string, direction: 'before' | 'after' | 'up' | 'down') => void
  onPin: (id: string) => void
  onSelect: (project: ProjectDirectoryItem) => void
}) {
  const { cancel, ...pointerEvents } = useProjectReorder({ id: project.id, disabled: busy || !manual, onDrag, onMove })
  return (
    <div
      data-project-directory-row={project.id}
      className={`group/project flex min-h-(--desktop-control-size) items-center rounded-md ${selected ? 'bg-primary/12 text-foreground' : 'hover:bg-accent'} ${dragging === project.id ? 'opacity-50' : ''}`}
    >
      {manual && (
        <button
          type="button"
          {...pointerEvents}
          aria-disabled={busy}
          aria-label={t('Reorder {{name}}', { name: project.name })}
          title={t('Drag to reorder. Use arrow keys to move.')}
          className="flex w-6 shrink-0 self-stretch touch-none cursor-grab items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-ring active:cursor-grabbing"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              cancel()
              return
            }
            if (busy) return
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
            event.preventDefault()
            onMove(project.id, project.id, event.key === 'ArrowUp' ? 'up' : 'down')
          }}
        >
          <GripVertical className="size-3.5" />
        </button>
      )}
      <ProjectPreview project={project} disabled={Boolean(dragging)}>
        <button
          type="button"
          aria-current={selected ? 'page' : undefined}
          data-project-select={project.id}
          className={`flex min-h-(--desktop-control-size) min-w-0 flex-1 items-center gap-2 rounded-md py-1 pr-1 text-left focus-visible:outline-ring ${manual ? 'pl-0' : 'pl-3'}`}
          onClick={() => onSelect(project)}
        >
          <Folder className={`size-4 shrink-0 ${selected ? 'text-primary' : 'text-muted-foreground'}`} />
          <span className="min-w-0 flex-1 truncate text-sm">{project.name}</span>
          {project.status === 'archived' && (
            <span className="shrink-0 text-xs text-muted-foreground">{t('Archived')}</span>
          )}
        </button>
      </ProjectPreview>
      <button
        type="button"
        data-project-pin={project.id}
        disabled={busy}
        aria-label={t(pinned ? 'Unpin project {{name}}' : 'Pin project {{name}}', { name: project.name })}
        aria-pressed={pinned}
        title={t(pinned ? 'Unpin' : 'Pin')}
        onClick={() => onPin(project.id)}
        className={`flex size-(--desktop-control-size) shrink-0 items-center justify-center rounded-md hover:bg-accent focus-visible:outline-ring disabled:opacity-50 ${pinned ? 'text-primary' : 'text-muted-foreground opacity-0 group-hover/project:opacity-100 group-focus-within/project:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100'}`}
      >
        <Pin className={`size-3.5 ${pinned ? 'fill-current' : ''}`} aria-hidden="true" />
      </button>
    </div>
  )
}

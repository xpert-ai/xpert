import { useState, type ReactNode } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/dialog'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Search } from '../../icons/hugeicons'

export type WorkflowDefinition<K extends string> = {
  kind: K
  group: string
  label: string
  icon: ReactNode
  description?: string
}
export function createWorkflowRegistry<K extends string>(definitions: readonly WorkflowDefinition<K>[]) {
  const entries = new Map<string, WorkflowDefinition<K>>()
  for (const item of definitions) {
    if (entries.has(item.kind)) throw new Error('Duplicate workflow kind: ' + item.kind)
    entries.set(item.kind, item)
  }
  return {
    get: (kind: string) => entries.get(kind),
    list: (filter?: (kind: K) => boolean) => definitions.filter((item) => !filter || filter(item.kind))
  }
}
export function WorkflowPalette<K extends string>({
  items,
  labels,
  onPick,
  onClose
}: {
  items: readonly WorkflowDefinition<K>[]
  labels: { title: string; search: string; empty: string }
  onPick: (kind: K) => void
  onClose: () => void
}) {
  const [query, set] = useState('')
  const visible = items.filter((item) =>
    [item.label, item.group, item.kind, item.description].some((v) =>
      v?.toLowerCase().includes(query.trim().toLowerCase())
    )
  )
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) onClose()
      }}
    >
      <DialogContent className="gap-3 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{labels.title}</DialogTitle>
        </DialogHeader>
        <div className="relative">
          <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            autoFocus
            className="pl-9"
            aria-label={labels.search}
            value={query}
            placeholder={labels.search}
            onChange={(e) => set(e.target.value)}
          />
        </div>
        <div className="grid max-h-[55dvh] gap-4 overflow-y-auto p-1">
          {[...new Set(visible.map((item) => item.group))].map((group) => (
            <section key={group} className="grid gap-1">
              <h3 className="px-1 text-xs font-semibold text-muted-foreground">{group}</h3>
              <div className="grid gap-1 sm:grid-cols-2">
                {visible
                  .filter((i) => i.group === group)
                  .map((i) => (
                    <Button
                      key={i.kind}
                      variant="ghost"
                      aria-label={i.label}
                      className="h-auto! min-h-(--xui-button-height) justify-start gap-2 px-2 py-2 text-left whitespace-normal"
                      onClick={() => onPick(i.kind)}
                    >
                      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted">{i.icon}</span>
                      <span className="grid gap-0.5">
                        {i.label}
                        {i.description && (
                          <span className="text-xs font-normal text-muted-foreground">{i.description}</span>
                        )}
                      </span>
                    </Button>
                  ))}
              </div>
            </section>
          ))}
          {!visible.length && <p className="py-6 text-center text-muted-foreground">{labels.empty}</p>}
        </div>
      </DialogContent>
    </Dialog>
  )
}

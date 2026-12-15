import { useEffect, useRef, useState } from 'react'
import { Button } from '@xpert-ai/shadcn-ui'
import { LoaderCircle } from '@/icons/hugeicons'
import { t, getLocale } from '../i18n'

export function useProjectResource<T>(load: () => Promise<T>, key: string, keepPrevious = false) {
  const loader = useRef(load)
  loader.current = load
  const [version, setVersion] = useState(0)
  const [result, setResult] = useState<{ key: string; data?: T; error: string; loading: boolean }>({
    key,
    error: '',
    loading: true
  })
  useEffect(() => {
    let active = true
    setResult((previous) => ({ key, data: keepPrevious ? previous.data : undefined, error: '', loading: true }))
    void loader.current().then(
      (data) => {
        if (active) setResult({ key, data, error: '', loading: false })
      },
      (error: unknown) => {
        if (active)
          setResult((previous) => ({
            key,
            data: keepPrevious ? previous.data : undefined,
            error: error instanceof Error ? error.message : String(error),
            loading: false
          }))
      }
    )
    return () => {
      active = false
    }
  }, [key, version])
  const visible =
    result.key === key ? result : { loading: true, error: '', data: keepPrevious ? result.data : undefined }
  return {
    data: visible.data,
    error: visible.error,
    loading: visible.loading,
    refresh: () => setVersion((value) => value + 1)
  }
}
export function ResourceState({ loading, error, refresh }: { loading: boolean; error: string; refresh: () => void }) {
  if (loading)
    return (
      <p role="status" className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
        <LoaderCircle className="size-4 animate-spin" />
        {t('Loading project…')}
      </p>
    )
  if (error)
    return (
      <div role="alert" className="space-y-3 py-4 text-sm">
        <p className="text-destructive">{error}</p>
        <Button variant="outline" onClick={refresh}>
          {t('Retry')}
        </Button>
      </div>
    )
  return null
}
export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-10 text-center text-sm text-muted-foreground">{children}</p>
}
export const taskLabels: Record<string, string> = {
  todo: 'To do',
  pending: 'To do',
  in_progress: 'In progress',
  review: 'In review',
  paused: 'Paused',
  done: 'Done',
  completed: 'Done',
  blocked: 'Blocked',
  cancelled: 'Cancelled',
  failed: 'Failed'
}
export function Status({ value }: { value?: string | null }) {
  const label = value
    ? {
        active: 'Active',
        archived: 'Archived',
        deprecated: 'Deprecated',
        available: 'Available',
        processing: 'Processing',
        running: 'In progress',
        ...taskLabels
      }[value] || value
    : '—'
  return (
    <span className="inline-flex shrink-0 items-center rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">
      {t(label)}
    </span>
  )
}
export function dateLabel(value?: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString(getLocale(), { month: 'short', day: 'numeric' })
}

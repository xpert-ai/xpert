import type { ExecutionObservationDisplayState } from '@xpert-ai/contracts'
export const statusClass: Record<ExecutionObservationDisplayState, string> = {
  running: 'bg-info/15 dark:bg-info/20 text-foreground',
  suspected_stale: 'bg-warning/15 dark:bg-warning/20 text-foreground',
  unverified: 'bg-muted/30 text-foreground',
  waiting: 'bg-warning/10 text-foreground',
  success: 'bg-success/10 dark:bg-success/10 text-foreground',
  error: 'bg-destructive/10 dark:bg-destructive/10 text-foreground',
  timeout: 'bg-destructive/10 dark:bg-destructive/10 text-foreground',
  pending: 'bg-muted dark:bg-muted text-muted-foreground',
  interrupted: 'bg-warning/10 dark:bg-warning/10 text-foreground',
  unknown: 'bg-muted dark:bg-muted text-muted-foreground'
}

export const statusTextClass: Record<ExecutionObservationDisplayState, string> = {
  running: 'text-info',
  suspected_stale: 'text-warning',
  unverified: 'text-muted-foreground',
  waiting: 'text-warning',
  success: 'text-success',
  error: 'text-destructive',
  timeout: 'text-destructive',
  pending: 'text-muted-foreground',
  interrupted: 'text-muted-foreground',
  unknown: 'text-muted-foreground'
}

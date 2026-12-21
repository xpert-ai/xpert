import type { AgentOutputItem, UserNotification } from '@xpert-ai/contracts'

export type NotificationRowData = { notice: UserNotification; item?: AgentOutputItem }
export type PipelineNotice = Extract<UserNotification, { kind: 'pipeline.event' | 'action.required' }>
export type NotificationGroup = { key: string; rows: NotificationRowData[] }

export function isPending({ notice, item }: NotificationRowData) {
  return (
    item?.workbench?.state === 'pending' ||
    (notice.kind === 'action.required' && notice.presentation.state === 'pending')
  )
}

export function notificationCategory(notice: UserNotification) {
  if (notice.kind === 'agent.completed') return 'scheduled'
  if (notice.kind === 'agent.output') return 'assistant'
  return notice.presentation.workbench.target === 'project.pipelines' ? 'pipeline' : 'assistant'
}

export function activityTime(notice: UserNotification) {
  return notice.kind === 'action.required' && notice.resolvedAt ? notice.resolvedAt : notice.createdAt
}

function groupKey(row: NotificationRowData) {
  const { notice, item } = row
  if (notice.kind === 'action.required' || notice.kind === 'pipeline.event') {
    const host = notice.presentation.workbench
    if (host.target === 'project.pipelines') {
      const scope = [host.organizationId, host.projectId]
      // Repeated recovery prompts can refer to different runs. Only the summary is shared.
      if (notice.kind === 'action.required' && isPending(row)) {
        return JSON.stringify([...scope, 'pending', notice.source.provider, notice.presentation.title])
      }
      return JSON.stringify([...scope, 'history', host.pipelineInstanceId])
    }
  }
  return JSON.stringify(['notice', notice.id, item?.id])
}

export function groupNotifications(rows: NotificationRowData[]): NotificationGroup[] {
  const groups = new Map<string, NotificationGroup>()
  const sorted = [...rows].sort((a, b) => Date.parse(activityTime(b.notice)) - Date.parse(activityTime(a.notice)))
  for (const row of sorted) {
    const key = groupKey(row)
    const group = groups.get(key)
    if (group) group.rows.push(row)
    else groups.set(key, { key, rows: [row] })
  }
  return [...groups.values()]
}

// The platform may supply a bilingual status as part of the title. Only split known
// platform labels for display. Navigation always uses the original notification.
export function noticeText(notice: PipelineNotice): { title: string; description?: string; message?: string } {
  const { title } = notice.presentation
  if (notice.presentation.workbench.target !== 'project.pipelines') return { title }
  const split = title.lastIndexOf(' · ')
  if (split < 1) return { title }
  const name = title.slice(0, split)
  const label = title.slice(split + 3)
  if (notice.kind === 'pipeline.event') return { title: name, description: label }
  if (notice.source.provider === 'project.pipeline.recovery') {
    if (label === '执行结果待检查 / Execution outcome requires inspection')
      return { title: name, message: 'Execution outcome requires inspection' }
    if (label === '流程执行失败，可手动恢复 / Pipeline recovery available')
      return { title: name, message: 'Pipeline recovery available' }
  }
  if (notice.source.provider === 'project.pipeline.human') {
    // Project and instance names can contain the same multi-part prefix.
    const parts = name.split(' · ')
    const repeated = parts.findIndex((part, i) => i > 0 && part === parts[0] && parts[i + 1] === parts[1])
    return { title: repeated > 0 ? parts.slice(repeated).join(' · ') : name, description: label }
  }
  return { title }
}

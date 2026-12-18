import type { ExecutionObservationDisplayState, ExecutionObservationRecord } from '@xpert-ai/contracts'

// Thread and workflow labels stay local. Native execution facts have the same
// meaning wherever the user opens them.
export const observationStates = {
  en: {
    running: 'Running',
    success: 'Completed',
    error: 'Failed',
    pending: 'Pending',
    timeout: 'Timed out',
    interrupted: 'Interrupted',
    unknown: 'Unknown',
    waiting: 'Waiting / paused',
    suspected_stale: 'No recent activity',
    unverified: 'Status unverified'
  },
  zh: {
    running: '执行中',
    success: '已完成',
    error: '失败',
    pending: '待处理',
    timeout: '超时',
    interrupted: '已中断',
    unknown: '未知',
    waiting: '等待 / 暂停',
    suspected_stale: '近期无活动',
    unverified: '状态待核实'
  }
} satisfies Record<'en' | 'zh', Record<ExecutionObservationDisplayState, string>>

export const observationFields = {
  en: {
    id: 'Execution ID',
    recordedStatus: 'Stored status',
    lastActivity: 'Last observed activity',
    lastToolStarted: 'Last tool start',
    lastToolCompleted: 'Last tool completion',
    lastEvent: 'Last reply / event',
    observedUntil: 'Observed until'
  },
  zh: {
    id: '执行 ID',
    recordedStatus: '平台原始状态',
    lastActivity: '最后观测活动',
    lastToolStarted: '最后工具开始',
    lastToolCompleted: '最后工具结束',
    lastEvent: '最后回复 / 事件',
    observedUntil: '观测截止'
  }
}

// Each View formats these timestamps in its selected time zone.
export function observationTimes(record: Pick<ExecutionObservationRecord, 'activity' | 'assessment'>) {
  return [
    ['lastActivity', record.activity?.lastActivityAt],
    ['lastEvent', record.activity?.lastEventAt],
    ['lastToolStarted', record.activity?.lastToolStartedAt],
    ['lastToolCompleted', record.activity?.lastToolCompletedAt],
    ['observedUntil', record.assessment?.endAt]
  ] as const
}

// The signed-in host chooses the other View and reauthorizes the destination.
// Embedders without this optional client command keep both Views independently usable.
export async function executionViewLink(
  send: (type: 'invokeClientCommand', body: object) => Promise<unknown>,
  action: 'available' | 'open' | 'setup',
  executionId?: string
) {
  try {
    const reply = await send('invokeClientCommand', {
      commandKey: 'activity_center_link',
      payload: executionId ? { action, executionId } : { action }
    })
    if (!reply || typeof reply !== 'object' || !('success' in reply) || reply.success !== true) return false
    if (action === 'available' && 'data' in reply && reply.data === 'setup') return 'setup' as const
    return true
  } catch {
    return false
  }
}

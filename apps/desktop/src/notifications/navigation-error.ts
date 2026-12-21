import type { NotificationWorkbench } from '@xpert-ai/contracts'

export type NavigationError = { message: string; fallback?: NotificationWorkbench }

/** Only a freshly read target may offer a second, explicitly requested navigation. */
export function notificationNavigationError(
  status: number | undefined,
  target?: NotificationWorkbench
): NavigationError {
  if (status === 401) return { message: 'Sign in again to open this notification.' }
  if (status === 403) return { message: 'Check your organization and access to this notification or its destination.' }
  if (status === 409) return { message: 'The workspace changed. Please retry.' }
  if (status === 410 || (status === 404 && !target))
    return { message: 'This notification or its destination is no longer available. Refresh notifications.' }
  if (status === 404 && target?.target === 'project.pipelines') {
    const { pipelineNodeId, ...round } = target
    return pipelineNodeId
      ? { message: 'This node could not be opened. You can check the same pipeline round.', fallback: round }
      : { message: 'The pipeline round or its workbench is unavailable. Check the project.' }
  }
  if (status === 0 || status === 408 || status === 502 || status === 503 || status === 504)
    return { message: 'Cannot reach Xpert. Check the network and service, then retry.' }
  return { message: 'This result is unavailable. Refresh your workspace and retry.' }
}

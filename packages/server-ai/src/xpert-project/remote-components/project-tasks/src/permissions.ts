import { createViewPermissions } from '../../../../shared/view-permissions'
import { canOpenExecution, canOpenWorkspace, hasViewAction, type Graph } from './bridge'
import type { PipelineGraph } from './pipeline/bridge'

// Read the current manifest on every check, including callbacks retained across host updates.
export const viewPermissions = createViewPermissions({
    'execution.open': () => canOpenExecution(),
    'workspace.open': () => canOpenWorkspace(),
    'pipeline.catalog': () => hasViewAction('pipeline-catalog'),
    'pipeline.refresh': () => hasViewAction('pipeline-refresh'),
    'pipeline.evidence': () => hasViewAction('pipeline-evidence'),
    'pipeline.handoff': () => hasViewAction('pipeline-handoff'),
    'pipeline.handoff.accept': () => hasViewAction('pipeline-handoff-accept'),
    'pipeline.handoff.execute': () => hasViewAction('pipeline-handoff-execute'),
    'pipeline.operations': () => hasViewAction('pipeline-operation-actions'),
    'pipeline.providers': () => hasViewAction('pipeline-provider-actions')
})

export const taskControls = {
    'task.check': 'request-check',
    'task.cancel': 'cancel-attempt',
    'task.decide': 'decide-task-reference'
} as const

export type TaskPermissions = ReturnType<typeof taskPermissions>
export function taskPermissions({ canEditPlan }: Pick<Graph, 'canEditPlan'>) {
    const allowed = (key: string) => canEditPlan === true && hasViewAction(key)
    return createViewPermissions({
        'task.update': () => allowed('change'),
        'task.check': () => allowed(taskControls['task.check']),
        'task.cancel': () => allowed(taskControls['task.cancel']),
        'task.decide': () => allowed(taskControls['task.decide'])
    })
}

export function pipelinePermissions(graph?: Pick<PipelineGraph, 'permissions'> | null) {
    const edit = graph?.permissions?.canEdit === true
    const manage = graph?.permissions?.canManage === true
    return createViewPermissions({
        'pipeline.execute': edit,
        'pipeline.decide': () => edit && hasViewAction('pipeline-decision'),
        'pipeline.retry': () => edit && hasViewAction('pipeline-retry'),
        'pipeline.cancel': () => edit && hasViewAction('pipeline-cancel'),
        'pipeline.nextRound': () => edit && hasViewAction('pipeline-next-round'),
        'pipeline.provider': () => edit && hasViewAction('pipeline-provider-action'),
        'pipeline.operation': () => manage && hasViewAction('pipeline-operation-action'),
        'pipeline.participants': () => manage && hasViewAction('pipeline-participant-configure')
    })
}

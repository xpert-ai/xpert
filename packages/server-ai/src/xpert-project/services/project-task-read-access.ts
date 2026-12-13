import { projectTaskViewQuerySchema, type XpertViewQuery } from '@xpert-ai/contracts'
import { ForbiddenException } from '@nestjs/common'
import type { ProjectAccessApi, ProjectTaskContext } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { timeline } from '../views/project-views'
import { projectViewRead } from './project-view-read-access'
import type { XpertProjectAccessService } from './project-access.service'
import { canProjectAction, scopedViewSubject } from './project-action.policy'

/** A View grant is scoped to this read. It never becomes a runtime project membership. */
export async function resolveTaskReadAccess(
    access: Pick<ProjectAccessApi, 'listReadable'>,
    { projectId, actor }: ProjectTaskContext
) {
    const grant = projectViewRead(projectId, timeline.viewKey)
    if (
        grant &&
        (actor.userId !== grant.userId ||
            actor.tenantId !== grant.tenantId ||
            actor.organizationId !== grant.organizationId)
    )
        throw new ForbiddenException()
    const subject = grant
        ? scopedViewSubject(grant)
        : (await access.listReadable({ actor, projectIds: [projectId] })).find((row) => row.projectId === projectId)
    if (!subject || !canProjectAction(subject, 'task.read'))
        throw new ForbiddenException(t('server-ai:Error.ProjectTaskAccessDenied'))
    return subject
}

/** Live invocation inspection can update runtime state. A scoped read is limited to persisted data. */
export async function authorizeTaskRuntimeRead(
    access: Pick<XpertProjectAccessService, 'assertCanRead'>,
    projectId: string
) {
    const grant = projectViewRead(projectId, timeline.viewKey)
    if (!grant) {
        await access.assertCanRead(projectId)
        return { canObserve: true }
    }
    if (!canProjectAction(scopedViewSubject(grant), 'task.read')) throw new ForbiddenException()
    return { canObserve: false }
}

/** Scope the existing task query contract without exposing legacy graph or execution result payloads. */
export function resolveTaskViewQuery(projectId: string, parameters?: XpertViewQuery['parameters']) {
    const scope = projectViewRead(projectId, timeline.viewKey)
    if (!scope)
        return parameters?.contractVersion === undefined ? undefined : projectTaskViewQuerySchema.parse(parameters)
    const query = projectTaskViewQuerySchema.safeParse(parameters ?? { contractVersion: 2, resource: 'task-index' })
    if (!query.success || query.data.resource === 'execution-result') throw new ForbiddenException()
    return query.data
}

export function useCompactPipelineGraph(projectId: string, version?: number) {
    return !!projectViewRead(projectId, timeline.viewKey) || version === 2
}

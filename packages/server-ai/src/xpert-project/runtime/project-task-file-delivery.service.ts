// Validate immutable file evidence before a file-stage summary is accepted.
// Ordinary tasks and historical decision replays retain their existing semantics.
import { Injectable, HttpException } from '@nestjs/common'
import { t } from 'i18next'
import { projectTaskFileDeliverySchema, type ProjectTaskDecisionInput } from '@xpert-ai/contracts'
import type { AgentInvocationScope } from '@xpert-ai/plugin-sdk'
import { ArtifactsService } from '../../artifacts/artifacts.service'
import { XpertProjectTask } from '../entities/project-task.entity'
import { XpertProjectTaskExecution } from '../entities/project-task-execution.entity'
import type { EntityManager } from 'typeorm'

export type FileStageErrorCode =
    | 'FILE_STAGE_ARTIFACTS_REQUIRED'
    | 'FILE_STAGE_OUTPUT_MISSING'
    | 'FILE_STAGE_ARTIFACT_SCOPE'
    | 'FILE_STAGE_REVIEW_REQUIRED'
    | 'FILE_STAGE_ARTIFACT_UNAVAILABLE'
export function fileStageError(code: FileStageErrorCode) {
    return new HttpException(
        { code, applied: false, message: t(`server-ai:Error.${code}`, { defaultValue: code }) },
        409
    )
}
@Injectable()
export class ProjectTaskFileDeliveryService {
    constructor(private readonly artifacts: ArtifactsService) {}
    async validate(
        task: XpertProjectTask,
        input: ProjectTaskDecisionInput,
        actor: Pick<AgentInvocationScope, 'tenantId' | 'organizationId' | 'userId'>,
        manager: EntityManager
    ) {
        if (!task.fileDelivery || input.outcome !== 'accept') return
        const requirements = projectTaskFileDeliverySchema.parse(task.fileDelivery)
        const refs = input.evidence.filter((ref) => ref.type === 'artifact')
        if (!refs.length || refs.length > 30) throw fileStageError('FILE_STAGE_ARTIFACTS_REQUIRED')
        const names: string[] = []
        for (const ref of refs) {
            let file: Awaited<ReturnType<ArtifactsService['readArtifactVersion']>>
            try {
                file = await this.artifacts.readArtifactVersion(
                    { artifactId: ref.artifactId, artifactVersionId: ref.versionId, purpose: 'copy' },
                    actor
                )
            } catch {
                throw fileStageError('FILE_STAGE_ARTIFACT_UNAVAILABLE')
            }
            if (
                file.artifact.projectId !== task.projectId ||
                file.artifact.tenantId !== actor.tenantId ||
                (file.artifact.organizationId ?? null) !== (actor.organizationId ?? null)
            )
                throw fileStageError('FILE_STAGE_ARTIFACT_SCOPE')
            names.push(file.fileName)
        }
        if (new Set(names).size !== names.length) throw fileStageError('FILE_STAGE_ARTIFACTS_REQUIRED')
        if (requirements.files.some((name) => !names.includes(name))) throw fileStageError('FILE_STAGE_OUTPUT_MISSING')
        if (requirements.requireExecutionReview) {
            const review = input.reviewExecutionId
                ? await manager.getRepository(XpertProjectTaskExecution).findOneBy({
                      id: input.reviewExecutionId,
                      projectId: task.projectId,
                      tenantId: actor.tenantId,
                      organizationId: actor.organizationId,
                      createdById: actor.userId
                  })
                : null
            if (review?.purpose?.type !== 'review' || review.purpose.mode !== 'execution')
                throw fileStageError('FILE_STAGE_REVIEW_REQUIRED')
        }
    }
}

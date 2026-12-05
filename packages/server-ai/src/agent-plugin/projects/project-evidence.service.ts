import { Injectable } from '@nestjs/common'
import { isDeepStrictEqual } from 'node:util'
import { CommandBus } from '@nestjs/cqrs'
import { ArtifactsService } from '../../artifacts/artifacts.service'
import { ReadProjectTaskAcceptanceCommand } from '../../xpert-project/commands/index'
import {
    type ProjectTaskAcceptanceReceipt,
    type ProjectPipelineContext,
    type ProjectPipelineOperationContext
} from '@xpert-ai/plugin-sdk'
import { AGENT_PROJECT_ADAPTERS as refs, type ProjectPipelineEvidenceRef } from '@xpert-ai/contracts'
import { AgentProjectRuntime, projectAppConflict } from './project-runtime.service'
import { projectStageEvidenceSchema, type ProjectStageEvidence } from './project-evidence.schema'
import { pipelineDigest } from '../../xpert-project/pipeline/persistence/pipeline-identity'
import { workspaceFileHash as fileSha256 } from '../../shared/volume/workspace-file-io'
import { pipelineAssistantTaskId } from '../../xpert-project/pipeline/runtime/pipeline-assistant-task'

export const projectEvidenceRef = (evidence: ProjectStageEvidence): ProjectPipelineEvidenceRef => ({
    resolverRef: refs.evidence,
    schemaRef: refs.evidenceSchema,
    objectKey: evidence.work.operationId,
    version: evidence.decisionId,
    digest: pipelineDigest(evidence),
    producerOperationId: evidence.work.operationId
})

@Injectable()
export class AgentProjectEvidence {
    constructor(
        private readonly store: AgentProjectRuntime,
        private readonly commands: CommandBus,
        private readonly artifacts: ArtifactsService
    ) {}
    async read(c: ProjectPipelineContext, ref: ProjectPipelineEvidenceRef, mode: 'read' | 'edit' = 'edit') {
        const row = await this.store.stage(c, ref.objectKey, mode)
        const accepted = await this.commands.execute(
            new ReadProjectTaskAcceptanceCommand(c, pipelineAssistantTaskId(row.context, row.id), ref.version)
        )
        if (!accepted) throw projectAppConflict('FORMAL_ACCEPTANCE_REQUIRED')
        const evidence = await this.build(c, row, accepted)
        if (!isDeepStrictEqual(projectEvidenceRef(evidence), ref))
            throw projectAppConflict('EVIDENCE_IDENTITY_MISMATCH')
        return evidence
    }
    async previous(c: ProjectPipelineOperationContext, mode: 'read' | 'edit' = 'edit') {
        const input = c.inputs.previous
        if (input?.kind !== 'evidence') throw projectAppConflict('PREVIOUS_EVIDENCE_REQUIRED')
        const value = await this.read(c, input.value, mode)
        if (
            value.work.roundId !== c.work.roundId ||
            value.work.generation !== c.work.generation ||
            value.work.inputDigest !== c.work.inputDigest
        )
            throw projectAppConflict('EVIDENCE_STALE')
        return value
    }
    async lineage(c: ProjectPipelineOperationContext, mode: 'read' | 'edit' = 'edit') {
        const result: ProjectStageEvidence[] = [],
            visited = new Set<string>()
        let current = c
        while (current.inputs.previous) {
            if (result.length >= 100) throw projectAppConflict('UPSTREAM_CHAIN_LIMIT')
            const previous = await this.previous(current, mode)
            if (
                visited.has(previous.work.operationId) ||
                previous.work.roundId !== c.work.roundId ||
                previous.work.generation !== c.work.generation ||
                previous.work.inputDigest !== c.work.inputDigest
            )
                throw projectAppConflict('UPSTREAM_CHAIN_INVALID')
            visited.add(previous.work.operationId)
            result.push(previous)
            current = { ...(await this.store.stage(c, previous.work.operationId, mode)).context, actor: c.actor }
        }
        return result.reverse()
    }
    async load(
        c: ProjectPipelineContext,
        ref: { artifactId: string; versionId: string },
        purpose: 'view' | 'copy' = 'copy'
    ) {
        const result = await this.artifacts.readArtifactVersion(
            {
                artifactId: ref.artifactId,
                artifactVersionId: ref.versionId,
                purpose
            },
            { tenantId: c.actor.tenantId, organizationId: c.actor.organizationId, userId: c.actor.userId }
        )
        if (
            result.artifact.projectId !== c.projectId ||
            result.artifact.tenantId !== c.actor.tenantId ||
            (result.artifact.organizationId ?? null) !== (c.actor.organizationId ?? null)
        )
            throw projectAppConflict('ARTIFACT_SCOPE_MISMATCH')
        return {
            ...result,
            reference: {
                ...ref,
                fileName: result.fileName,
                size: result.buffer.length,
                sha256: fileSha256(result.buffer)
            }
        }
    }
    async submit(c: ProjectPipelineContext, conversationId: string, operationId: string, taskId: string) {
        const row = await this.store.stage(c, operationId)
        if (
            row.context.executor.conversationId !== conversationId ||
            (row.context.executor.userId ?? row.context.actor.userId) !== c.actor.userId
        )
            throw projectAppConflict('EXECUTOR_SCOPE_MISMATCH')
        if (taskId !== pipelineAssistantTaskId(row.context, operationId))
            throw projectAppConflict('STAGE_TASK_MISMATCH')
        if (row.result) return { submitted: true, evidence: row.result }
        await this.store.assertActive(row, c)
        const accepted = await this.commands.execute(new ReadProjectTaskAcceptanceCommand(c, taskId))
        if (!accepted) throw projectAppConflict('FORMAL_ACCEPTANCE_REQUIRED')
        const evidence = await this.build(c, row, accepted)
        await this.store.assertActive(row, c)
        const fresh = await this.commands.execute(new ReadProjectTaskAcceptanceCommand(c, taskId))
        if (!isDeepStrictEqual(fresh, accepted)) throw projectAppConflict('ACCEPTANCE_CHANGED')
        // The Pipeline worker persists this reference in the existing operation receipt.
        return { submitted: true, evidence: projectEvidenceRef(evidence) }
    }
    private async build(
        c: ProjectPipelineContext,
        row: Awaited<ReturnType<AgentProjectRuntime['stage']>>,
        accepted: ProjectTaskAcceptanceReceipt
    ) {
        const taskId = pipelineAssistantTaskId(row.context, row.id)
        if (accepted.projectId !== c.projectId || accepted.taskId !== taskId)
            throw projectAppConflict('STAGE_TASK_MISMATCH')
        if (accepted.conversationId !== row.context.executor.conversationId)
            throw projectAppConflict('EXECUTOR_SCOPE_MISMATCH')
        if (accepted.artifacts.length > 30) throw projectAppConflict('ARTIFACT_COUNT_LIMIT')
        const materials = []
        for (const ref of accepted.artifacts) materials.push(await this.load(c, ref))
        const { app, reference } = await this.store.app(
            row.context.parameters.agentProjectApp,
            row.context.executor.workspaceId
        )
        const stage = app.declaration.stages[row.stage]
        if (!stage) throw projectAppConflict('STAGE_NOT_DECLARED')
        if (stage.requireExecutionReview && (accepted.review?.mode !== 'execution' || !accepted.review.executionId))
            throw projectAppConflict('EXECUTION_REVIEW_REQUIRED')
        const names = materials.map((file) => file.fileName)
        if (!materials.length || new Set(names).size !== names.length)
            throw projectAppConflict('UNIQUE_OUTPUT_FILES_REQUIRED')
        if (stage.files.some((name) => !names.includes(name))) throw projectAppConflict('REQUIRED_FILE_MISSING')
        const previous = row.context.inputs.previous
        if (previous && previous.kind !== 'evidence') throw projectAppConflict('PREVIOUS_EVIDENCE_REQUIRED')
        return projectStageEvidenceSchema.parse({
            schemaVersion: 1,
            app: reference,
            stage: row.stage,
            work: row.context.work,
            taskId,
            taskRevision: accepted.taskRevision,
            decisionId: accepted.decisionId,
            reviewExecutionId: accepted.review?.executionId ?? null,
            previousDigest: previous?.kind === 'evidence' ? previous.value.digest : null,
            artifacts: materials.map((file) => ({ ...file.reference, mimeType: file.mimeType }))
        })
    }
}

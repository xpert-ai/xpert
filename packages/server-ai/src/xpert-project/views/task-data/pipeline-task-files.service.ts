import { Injectable, NotFoundException } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { ViewExtensionService } from '@xpert-ai/server-core'
import type { XpertViewFileAccessRequest } from '@xpert-ai/contracts'
import type { ProjectTaskContext, XpertViewFileResource } from '@xpert-ai/plugin-sdk'
import { createHash } from 'node:crypto'
import { DataSource } from 'typeorm'
import { z } from 'zod'
import { ProjectPipelineOperationEntity, ProjectPipelineRunEntity } from '../../pipeline/persistence/pipeline.entity'
import { ReadPipelineResultQuery } from '../../queries/read-pipeline-result.query'
import { ProjectTaskRuntimeReadService } from '../../runtime/project-task-runtime-read.service'
import { projectionScope } from '../../services/task-projection/project-task-projection.writer'
import { timeline } from '../project-views'

type Detail = Awaited<ReturnType<ProjectTaskRuntimeReadService['get']>>
const uuid = z.string().uuid()
const targetSchema = z.tuple([uuid, uuid, z.string().regex(/^[\w-]{43}$/)])
const unavailable = () => new NotFoundException('Pipeline file unavailable')

/** Resolve only committed outputs from this attempt. A target identifies a file, never grants access. */
@Injectable()
export class PipelineTaskFilesService {
    constructor(
        private readonly db: DataSource,
        private readonly queries: QueryBus,
        private readonly views: ViewExtensionService,
        private readonly runtime: ProjectTaskRuntimeReadService
    ) {}

    private async entries(context: ProjectTaskContext, detail: Detail, executionId: string) {
        const execution = detail.executions.find((item) => item.id === executionId && item.taskId === detail.id)
        if (
            detail.controlKind !== 'pipeline' ||
            !detail.pipelineInstanceId ||
            !detail.sourceKey ||
            !execution ||
            execution.invocationId ||
            execution.status !== 'succeeded' ||
            !execution.sourceKey ||
            !uuid.safeParse(execution.sourceKey).success
        )
            return []
        const scope = projectionScope(context)
        const operation = await this.db.manager.findOneBy(ProjectPipelineOperationEntity, {
            ...scope,
            id: execution.sourceKey,
            nodeInstanceId: detail.sourceKey,
            instanceId: detail.pipelineInstanceId,
            state: 'accepted'
        })
        if (!operation) return []
        const run = await this.db.manager.findOneBy(ProjectPipelineRunEntity, {
            ...scope,
            id: operation.runId,
            instanceId: operation.instanceId
        })
        const origin = run?.origin?.assistant
        if (!origin) return []
        const result = await this.queries.execute(
            new ReadPipelineResultQuery(
                context.projectId,
                {
                    instanceId: operation.instanceId,
                    roundId: operation.roundId
                },
                operation.id
            )
        )
        if (result.runId !== operation.runId || result.roundId !== operation.roundId) throw unavailable()

        const files = new Map<
            string,
            {
                title: string
                description?: string
                targetId: string
                file: { viewKey: string; fileKey: string; targetId?: string }
                xpertId: string
                conversationId: string
            }
        >()
        for (const card of result.cards) {
            for (const content of card.content ?? []) {
                if (content.kind !== 'file-list') continue
                for (const { title, description, file } of content.files) {
                    if (!file || file.viewKey === timeline.viewKey) continue
                    const { xpertId, conversationId } = origin
                    const digest = createHash('sha256')
                        .update(
                            JSON.stringify([
                                context.projectId,
                                operation.id,
                                xpertId,
                                conversationId,
                                file.viewKey,
                                file.fileKey,
                                file.targetId
                            ])
                        )
                        .digest('base64url')
                    const targetId = [detail.id, executionId, digest].join(':')
                    files.set(targetId, { title, description, targetId, file, xpertId, conversationId })
                }
            }
        }
        return [...files.values()]
    }

    async list(context: ProjectTaskContext, detail: Detail, executionId: string) {
        return (await this.entries(context, detail, executionId)).map(({ title, description, targetId }) => ({
            title,
            description,
            targetId
        }))
    }

    async download(context: ProjectTaskContext, input: XpertViewFileAccessRequest): Promise<XpertViewFileResource> {
        const parsed = targetSchema.safeParse(input.targetId?.split(':'))
        if (input.purpose !== 'download' || input.fileKey !== 'pipeline-output' || !parsed.success) throw unavailable()
        const [taskId, executionId] = parsed.data
        const detail = await this.runtime.get(context.projectId, taskId, false, {
            executionId,
            includeDecisions: false
        })
        const entry = (await this.entries(context, detail, executionId)).find(
            (item) => item.targetId === input.targetId
        )
        if (!entry) throw unavailable()
        const { resource } = await this.views.resolveViewFileResource(
            'agent',
            entry.xpertId,
            entry.file.viewKey,
            { purpose: 'download', fileKey: entry.file.fileKey, targetId: entry.file.targetId },
            { runtimeScope: { projectId: context.projectId, conversationId: entry.conversationId } }
        )
        const ref = resource.reference
        if (
            ref.source !== 'platform.workspace.files' ||
            ref.catalog !== 'projects' ||
            ref.scopeId !== context.projectId ||
            ref.projectId !== context.projectId ||
            ref.tenantId !== context.actor.tenantId ||
            ref.organizationId !== context.actor.organizationId ||
            ref.userId !== context.actor.userId
        )
            throw unavailable()
        return resource
    }
}

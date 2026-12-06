import { Injectable } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { isDeepStrictEqual } from 'node:util'
import type { ProjectPipelineContext, ProjectPipelineAssistantContext } from '@xpert-ai/plugin-sdk'
import { agentProjectAppReferenceSchema, type ProjectPipelineSubjectVersion } from '@xpert-ai/contracts'
import { ProjectAccessRuntimeService } from '../../xpert-project/services/project-access-runtime.service'
import { ReadProjectPipelineOperationQuery } from '../../xpert-project/queries/index'
import { AgentPluginInstallationsService } from '../installations/agent-plugin-installations.service'
import { assertAgentPluginStorage } from '../packages/agent-plugin-storage-error'
import { parseProjectStageContext } from './project-runtime.schema'
import { AgentProjectSubject } from './project-subject'
import { projectAppConflict } from './project-errors'
export { projectAppConflict } from './project-errors'

/** Reads existing operation records; this adapter owns no stage persistence. */
@Injectable()
export class AgentProjectRuntime {
    constructor(
        private readonly installations: AgentPluginInstallationsService,
        private readonly subjects: AgentProjectSubject,
        private readonly accessService: ProjectAccessRuntimeService,
        private readonly queries: QueryBus
    ) {}
    async app(reference: unknown, workspaceId?: string) {
        const ref = agentProjectAppReferenceSchema.parse(reference)
        const resolved = await this.installations.reference(
            { bindingId: ref.bindingId, version: ref.version },
            workspaceId
        )
        if (!resolved || resolved.pkg.digest !== ref.digest) throw projectAppConflict('APP_VERSION_UNAVAILABLE')
        await assertAgentPluginStorage(resolved.pkg)
        const app = resolved.pkg.descriptor.projectApps?.find((app) => app.declaration.key === ref.key)
        if (!app) throw projectAppConflict('APP_COMPONENT_UNAVAILABLE')
        return { app, pkg: resolved.pkg, reference: ref }
    }
    async current(c: ProjectPipelineContext, version: ProjectPipelineSubjectVersion) {
        if (!(await this.subjects.checkCurrent(c, version))) throw projectAppConflict('SUBJECT_IDENTITY_MISMATCH')
    }
    async stage(c: ProjectPipelineContext, id: string, mode: 'read' | 'edit' = 'edit') {
        const operation = await this.queries.execute(new ReadProjectPipelineOperationQuery(c, id, mode))
        if (!operation.executor) throw projectAppConflict('EXECUTOR_SCOPE_MISMATCH')
        return {
            id: operation.id,
            stage: operation.nodeKey,
            context: parseProjectStageContext({ ...operation.context, executor: operation.executor }),
            result: operation.receipt?.status === 'succeeded' ? (operation.receipt.outputs.result ?? null) : null,
            active: operation.active
        }
    }
    async begin(c: ProjectPipelineAssistantContext) {
        const context = parseProjectStageContext(c)
        await this.current(c, context.subjects[0])
        const access = await this.accessService.assertEdit(c)
        const { app, pkg } = await this.app(c.parameters.agentProjectApp, c.executor.workspaceId)
        if (
            access.applicationKey !== `agent-plugin/${pkg.descriptor.name}:${app.declaration.key}` ||
            access.projectTypeKey !== app.declaration.projectType.key
        )
            throw projectAppConflict('PIPELINE_APP_BINDING_MISMATCH')
        const operation = await this.queries.execute(
            new ReadProjectPipelineOperationQuery(c, c.work.operationId, 'edit')
        )
        const { executor, ...input } = context
        if (
            !isDeepStrictEqual(operation.context, input) ||
            (operation.executor && !isDeepStrictEqual(operation.executor, executor))
        )
            throw projectAppConflict('STAGE_IDENTITY_CONFLICT')
        if (!app.declaration.stages[operation.nodeKey]) throw projectAppConflict('STAGE_NOT_DECLARED')
        if (!operation.active) throw projectAppConflict('STAGE_NOT_ACTIVE')
        return { stage: operation.nodeKey }
    }
    async assertActive(row: Awaited<ReturnType<AgentProjectRuntime['stage']>>, caller: ProjectPipelineContext) {
        await this.current(caller, row.context.subjects[0])
        const operation = await this.queries.execute(new ReadProjectPipelineOperationQuery(caller, row.id, 'edit'))
        if (!operation.active) throw projectAppConflict('STAGE_NOT_ACTIVE')
    }
}

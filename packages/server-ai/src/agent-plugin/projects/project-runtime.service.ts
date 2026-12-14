import { Injectable } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { isDeepStrictEqual } from 'node:util'
import type { ProjectPipelineContext, ProjectPipelineAssistantContext } from '@xpert-ai/plugin-sdk'
import {
    agentProjectAppReferenceSchema,
    agentPipelineTemplateReferenceSchema,
    isProjectPipelineApplicable,
    type ProjectPipelineSubjectVersion,
    type ProjectPipelineJsonValue
} from '@xpert-ai/contracts'
import { AgentPipelineTemplateResources } from '../pipeline-templates/template-resources.service'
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
        private readonly queries: QueryBus,
        private readonly templates: AgentPipelineTemplateResources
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
    async source(parameters: { [key: string]: ProjectPipelineJsonValue }, workspaceId?: string) {
        if (parameters.pipelineTemplate !== undefined) {
            if (parameters.agentProjectApp !== undefined) throw projectAppConflict('STAGE_SOURCE_AMBIGUOUS')
            const resolved = await this.templates.resolve(
                agentPipelineTemplateReferenceSchema.parse(parameters.pipelineTemplate),
                workspaceId
            )
            return {
                kind: 'pipeline_template' as const,
                ...resolved,
                stages: resolved.template.declaration.stages,
                skillKey: resolved.template.declaration.skillKey
            }
        }
        const resolved = await this.app(parameters.agentProjectApp, workspaceId)
        return {
            kind: 'project_app' as const,
            ...resolved,
            stages: resolved.app.declaration.stages,
            skillKey: resolved.app.declaration.skillKey
        }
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
        const source = await this.source(c.parameters, c.executor.workspaceId)
        if (
            source.kind === 'pipeline_template'
                ? !isProjectPipelineApplicable(source.template.configuration.template, access)
                : access.applicationKey !==
                      `agent-plugin/${source.pkg.descriptor.name}:${source.app.declaration.key}` ||
                  access.projectTypeKey !== source.app.declaration.projectType.key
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
        if (!source.stages[operation.nodeKey]) throw projectAppConflict('STAGE_NOT_DECLARED')
        if (!operation.active) throw projectAppConflict('STAGE_NOT_ACTIVE')
        return { stage: operation.nodeKey }
    }
    async assertActive(row: Awaited<ReturnType<AgentProjectRuntime['stage']>>, caller: ProjectPipelineContext) {
        await this.current(caller, row.context.subjects[0])
        const operation = await this.queries.execute(new ReadProjectPipelineOperationQuery(caller, row.id, 'edit'))
        if (!operation.active) throw projectAppConflict('STAGE_NOT_ACTIVE')
    }
}

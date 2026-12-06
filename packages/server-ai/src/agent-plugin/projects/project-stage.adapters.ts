import { CommandBus } from '@nestjs/cqrs'
import { EnsureProjectPipelineTaskCommand, ReadProjectTaskAcceptanceCommand } from '../../xpert-project/commands/index'
import { pipelineAssistantTaskId } from '../../xpert-project/pipeline/runtime/pipeline-assistant-task'
import { Injectable } from '@nestjs/common'
import { isDeepStrictEqual } from 'node:util'
import {
    AGENT_PROJECT_ADAPTERS as refs,
    projectPipelineSubjectVersionSchema,
    type ProjectPipelineOperationReceipt
} from '@xpert-ai/contracts'
import {
    ProjectPipelineRuntimeAdapterProvider as Adapter,
    type ProjectPipelineContext,
    type ProjectPipelineAssistantContext,
    type ProjectPipelineOperationContext
} from '@xpert-ai/plugin-sdk'
import { AgentProjectRuntime, projectAppConflict } from './project-runtime.service'
import { AgentProjectEvidence } from './project-evidence.service'
import { projectStageEvidenceSchema } from './project-evidence.schema'
import { readVerifiedAgentPluginFile } from '../packages/agent-plugin-storage-error'
import { AgentProjectApprovalPolicy } from './project-approval.policy'

@Injectable()
@Adapter('schema', refs.subjectSchema)
export class AgentProjectSubjectSchema {
    readonly kind = 'schema' as const
    readonly ref = refs.subjectSchema
    parse(value: unknown) {
        return projectPipelineSubjectVersionSchema.parse(value)
    }
}
@Injectable()
@Adapter('schema', refs.evidenceSchema)
export class AgentProjectEvidenceSchema {
    readonly kind = 'schema' as const
    readonly ref = refs.evidenceSchema
    parse(value: unknown) {
        return projectStageEvidenceSchema.parse(value)
    }
}
@Injectable()
@Adapter('evidence', refs.evidence)
export class AgentProjectEvidenceResolver {
    readonly kind = 'evidence' as const
    readonly ref = refs.evidence
    constructor(readonly evidence: AgentProjectEvidence) {}
    read(c: ProjectPipelineContext, ref: import('@xpert-ai/contracts').ProjectPipelineEvidenceRef) {
        return this.evidence.read(c, ref, 'read')
    }
}
@Injectable()
export class AgentProjectStageOperations {
    constructor(
        readonly store: AgentProjectRuntime,
        readonly evidence: AgentProjectEvidence,
        readonly commands: CommandBus
    ) {}
    async prepare(c: ProjectPipelineAssistantContext) {
        const { stage: stageKey } = await this.store.begin(c)
        const { app, pkg } = await this.store.app(c.parameters.agentProjectApp, c.executor.workspaceId)
        const stage = app.declaration.stages[stageKey]
        const instructions = await readVerifiedAgentPluginFile(pkg, stage.instructions)
        // Stages share current Project files; retries reuse the same run paths.
        const projectFiles = Object.fromEntries(
            Object.entries(app.declaration.stages).map(([key, value]) => [
                key,
                value.files.map((name) => `.agent-project/runs/${c.work.runId}/${key}/${name}`)
            ])
        )
        const { taskId } = await this.commands.execute(
            new EnsureProjectPipelineTaskCommand(c, stageKey, [
                instructions,
                `Deliver these Project files: ${projectFiles[stageKey].join(', ')}.`
            ])
        )
        return {
            prompt: [
                `Complete Project Pipeline stage ${stageKey} using the installed ${app.declaration.skillKey} skill.`,
                instructions,
                `Business context:\n${JSON.stringify(c.context, null, 2)}`,
                `Project-relative file paths for this run:\n${JSON.stringify(projectFiles, null, 2)}\nRead current files from completed stages and write this stage's outputs at its listed paths.`,
                `Pass the instructions, business context and file paths to the executor. Read referenced Project files directly and reconcile changes as needed.`,
                `Reuse summary task ${taskId} with implementation children and normal file delivery.${stage.requireExecutionReview ? ' Independent execution review is required.' : ''} Formal acceptance means the stage objective is met. It automatically collects the stage files and advances the Pipeline.`
            ].join('\n\n'),
            context: { agentProjectOperationId: c.work.operationId, projectTaskId: taskId }
        }
    }
    async collect(c: ProjectPipelineAssistantContext) {
        const row = await this.store.stage(c, c.work.operationId)
        await this.store.current(c, c.subjects[0])
        if (
            !isDeepStrictEqual(row.context.work, c.work) ||
            row.context.executor.conversationId !== c.executor.conversationId
        )
            throw projectAppConflict('EXECUTOR_SCOPE_MISMATCH')
        if (row.result) return { result: row.result }
        const taskId = pipelineAssistantTaskId(c, c.work.operationId)
        const accepted = await this.commands.execute(new ReadProjectTaskAcceptanceCommand(c, taskId))
        if (!accepted) return null
        const result = await this.evidence.submit(c, c.executor.conversationId, c.work.operationId, taskId)
        return { result: result.evidence }
    }
}
@Injectable()
@Adapter('assistant_operation', refs.initialOperation)
export class AgentProjectInitialStage {
    readonly kind = 'assistant_operation' as const
    readonly ref = refs.initialOperation
    constructor(readonly operations: AgentProjectStageOperations) {}
    prepare(c: ProjectPipelineAssistantContext) {
        return this.operations.prepare(c)
    }
    collect(c: ProjectPipelineAssistantContext) {
        return this.operations.collect(c)
    }
}
@Injectable()
@Adapter('assistant_operation', refs.operation)
export class AgentProjectContinuationStage {
    readonly kind = 'assistant_operation' as const
    readonly ref = refs.operation
    constructor(readonly operations: AgentProjectStageOperations) {}
    prepare(c: ProjectPipelineAssistantContext) {
        return this.operations.prepare(c)
    }
    collect(c: ProjectPipelineAssistantContext) {
        return this.operations.collect(c)
    }
}
@Injectable()
@Adapter('completion', refs.completion)
export class AgentProjectStageCompletion {
    readonly kind = 'completion' as const
    readonly ref = refs.completion
    constructor(readonly evidence: AgentProjectEvidence) {}
    async evaluate(c: ProjectPipelineOperationContext, receipt: ProjectPipelineOperationReceipt) {
        if (receipt.status !== 'succeeded') return { status: 'pending' as const, code: 'PROJECT_OUTPUT_PENDING' }
        const ref = receipt.outputs.result
        if (!ref) return { status: 'rejected' as const, code: 'PROJECT_EVIDENCE_REQUIRED' }
        const evidence = await this.evidence.read(c, ref)
        if (!isDeepStrictEqual(evidence.work, c.work)) throw projectAppConflict('EVIDENCE_IDENTITY_MISMATCH')
        return { status: 'accepted' as const, evidence: [ref] }
    }
}
export const agentProjectStageAdapters = [
    AgentProjectApprovalPolicy,
    AgentProjectSubjectSchema,
    AgentProjectEvidenceSchema,
    AgentProjectEvidenceResolver,
    AgentProjectStageOperations,
    AgentProjectInitialStage,
    AgentProjectContinuationStage,
    AgentProjectStageCompletion
]

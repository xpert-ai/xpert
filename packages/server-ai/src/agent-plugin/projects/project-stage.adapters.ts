import { CommandBus } from '@nestjs/cqrs'
import { EnsureProjectPipelineTaskCommand, ReadProjectTaskAcceptanceCommand } from '../../xpert-project/commands/index'
import { pipelineAssistantTaskId } from '../../xpert-project/pipeline/runtime/pipeline-assistant-task'
import { Injectable } from '@nestjs/common'
import { isDeepStrictEqual } from 'node:util'
import {
    AGENT_PROJECT_ADAPTERS as refs,
    projectPipelineSubjectVersionSchema,
    resolveI18nText,
    type ProjectPipelineOperationReceipt
} from '@xpert-ai/contracts'
import {
    ProjectPipelineRuntimeAdapterProvider as Adapter,
    RequestContext,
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
        const source = await this.store.source(c.parameters, c.executor.workspaceId)
        const { stages, skillKey, pkg } = source
        const stage = stages[stageKey]
        const instructionPath = resolveI18nText(stage.instructions, RequestContext.getLanguageCode())
        if (!instructionPath) throw projectAppConflict('STAGE_INSTRUCTIONS_UNAVAILABLE')
        const instructions = await readVerifiedAgentPluginFile(pkg, instructionPath)
        // Stages share current Project files; retries reuse the same run paths.
        const projectFiles = Object.fromEntries(
            Object.entries(stages).map(([key, value]) => [
                key,
                value.files.map((name) => `.agent-project/runs/${c.work.runId}/${key}/${name}`)
            ])
        )
        const previous = c.inputs.previous
        const priorEvidence = previous?.kind === 'evidence' ? await this.evidence.read(c, previous.value) : null
        const description = JSON.stringify(
            {
                businessContext: c.context,
                plannedProjectOutputs: projectFiles[stageKey],
                priorAcceptedEvidence: priorEvidence,
                pathMeaning:
                    'Planned Project outputs must be created explicitly relative to the Project root. Artifact export does not populate these paths. Delivery files are relative to the Invocation handoff directory. Locate actual predecessor files and verify their accepted hashes before use.'
            },
            null,
            2
        )
        if (description.length > 32000) throw projectAppConflict('FILE_STAGE_CONTEXT_TOO_LARGE')
        const { taskId } = await this.commands.execute(
            new EnsureProjectPipelineTaskCommand(
                c,
                stageKey,
                [
                    instructions,
                    `Planned Project output paths (the executor must create them): ${projectFiles[stageKey].join(', ')}.`
                ],
                {
                    version: 1,
                    operationId: c.work.operationId,
                    files: stage.files,
                    requireExecutionReview: stage.requireExecutionReview ?? false
                },
                description
            )
        )
        return {
            // Existing chat resource selection loads this exact package's Skills and tools for the stage.
            // It rechecks published Assistant access and package availability at native dispatch.
            ...(source.kind === 'pipeline_template'
                ? {
                      humanInput: {
                          runtimeResources: {
                              revision: 0,
                              resources: [{ bindingId: source.reference.bindingId, version: source.reference.version }]
                          }
                      }
                  }
                : {}),
            prompt: [
                `Complete Project Pipeline stage ${stageKey}.${skillKey ? ` Use the installed ${skillKey} skill.` : ''}`,
                instructions,
                `Prior accepted immutable evidence (Artifact versions are authoritative; this does not assert that Project copies exist):\n${JSON.stringify(priorEvidence, null, 2)}`,
                `Business context:\n${JSON.stringify(c.context, null, 2)}`,
                `Planned Project-relative output paths for this run:\n${JSON.stringify(projectFiles, null, 2)}\nThese are output destinations, not observed input locations. No automatic copy to these paths occurs during Artifact export or stage acceptance. Have the executor create this stage's listed Project files explicitly.`,
                `Before delegating a successor, inspect the prior accepted task/result and use file tools to locate the actual candidate or original invocation handoff. Pass the confirmed input paths and accepted SHA-256/size to the executor. Do not describe a planned path as an existing input, infer a path from a filename, or claim a missing file is a mount problem. If no copy can be located, report the missing input; never substitute unverified content. Verify bytes against the accepted Artifacts before tests.`,
                `Project-relative paths are relative to the selected Project root, not the current shell directory or invocation handoff. Sandbox file tools use workspace-relative paths; the Runtime task file supplies its actual workspace and handoff roots. Preserve the full relative path, including any explicitly requested workarea subdirectory, without adding or stripping prefixes. Pass these path meanings with the business instructions to the executor.`,
                `Task ownership: ${taskId} is an ordinary summary container, not an executable task. project_dispatch_task cannot execute summaries or Pipeline-managed stage tasks. Use project_create_tasks to create an ordinary kind="task" child with parentTaskId="${taskId}", then choose that child's current revision and a Runtime for execution. Its acceptance reference can satisfy the parent summary.`,
                `Stage completion target: summary task ${taskId}. A child task decisionRef accepts only that child; it does not submit the stage output. The summary's own project_get_task decisionOptions references an eligible child execution. When the objective is met, accept using that summary decisionRef and confirm receipt.taskId equals ${taskId}. Summary acceptance includes its selected child atomically. Ending after only child acceptance leaves this stage incomplete.`,
                `Reuse summary task ${taskId} with implementation children and normal file delivery.${stage.requireExecutionReview ? ' Independent execution review is required.' : ''} Formal acceptance means the stage objective is met. The selected implementation must export immutable Artifacts named for every required stage file. Request delivery={mode:"files",paths:[...]} using exact invocation-relative filenames and ensure the executor writes those files in its handoff directory as well as the listed Project paths. Inspect fileDelivery and the immutable Artifact references in the task result; use Project file tools to read the located source, reports and test logs before accepting the summary. Parsed attachments and Pipeline result presentation are not file content readers. A delivery failure requires recovery of the original invocation, not another Coding execution. Acceptance collects these immutable versions and advances the Pipeline.`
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

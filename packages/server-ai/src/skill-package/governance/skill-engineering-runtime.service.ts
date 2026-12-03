import { Injectable } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { z } from 'zod/v3'
import { SkillEngineeringRuntimeCapability, type SkillEngineeringApi } from '@xpert-ai/plugin-sdk'
import {
    skillPageSchema,
    skillTriageSchema,
    authorManagedSkillSchema,
    submitSkillChangeSchema,
    skillFeedbackInputSchema,
    skillAdoptionChoiceSchema,
    skillVerificationSchema,
    skillDeliveryStartSchema,
    skillPipelineRefs,
    type SkillPageInput,
    type SkillTriageInput,
    type AuthorManagedSkill,
    type SubmitSkillChange,
    type SkillFeedbackInput,
    type SkillAdoptionChoiceInput,
    type SkillVerificationInput,
    type SkillDeliveryStart
} from '@xpert-ai/contracts'
import { RuntimeCapabilityProvider } from '../../shared/runtime'
import { XpertProjectAccessService } from '../../xpert-project/services/project-access.service'
import { ListProjectDeliveryBindingsQuery } from '../../xpert-project/queries/index'
import { StartSkillDeliveryCommand, SubmitSkillChangeCommand } from './commands/index'
import { SkillGovernanceService } from './skill-governance.service'
import { SkillImprovementService } from './skill-improvement.service'
import { SkillRequestService } from './skill-request.service'
import { managedSkillIdSchema, skillReadFileSchema } from './skill-governance.schema'
import { skillGovernanceError } from './skill-governance.errors'

const validate = <Output, Input>(schema: z.ZodType<Output, z.ZodTypeDef, Input>, input: unknown): Output => {
    const parsed = schema.safeParse(input)
    if (!parsed.success) throw skillGovernanceError('skill_request_invalid')
    return parsed.data
}

/** The existing plugin capability is a validated adapter; domain services retain live authorization and policy. */
@Injectable()
@RuntimeCapabilityProvider(SkillEngineeringRuntimeCapability)
export class SkillEngineeringRuntimeService implements SkillEngineeringApi {
    constructor(
        private readonly governance: SkillGovernanceService,
        private readonly improvement: SkillImprovementService,
        private readonly requestsService: SkillRequestService,
        private readonly projects: XpertProjectAccessService,
        private readonly commands: CommandBus,
        private readonly queries: QueryBus
    ) {}

    startDelivery(input: SkillDeliveryStart) {
        return this.commands.execute(new StartSkillDeliveryCommand(validate(skillDeliveryStartSchema, input)))
    }
    catalog(input: SkillPageInput) {
        return this.governance.catalog(validate(skillPageSchema, input))
    }
    async get(skillId: string) {
        const skill = await this.governance.get(validate(managedSkillIdSchema, skillId))
        if (!skill.draftSnapshotId) throw skillGovernanceError('skill_snapshot_not_found')
        const { row } = await this.governance.snapshot(skill.id, skill.draftSnapshotId)
        const { role, project } = await this.projects.assertCanRead(skill.engineeringProjectId)
        const editor = project.status !== 'archived' && ['owner', 'manager', 'editor', 'assistant'].includes(role)
        const actor = this.governance.identity(),
            reviewer = skill.reviewerIds.includes(actor.userId)
        const deliveryBindings = editor
            ? await this.queries.execute(
                  new ListProjectDeliveryBindingsQuery({ actor, projectId: project.id }, skillPipelineRefs.subject)
              )
            : []
        return {
            ...this.governance.summary(skill),
            files: row.manifest.files,
            packageHash: row.manifest.packageHash,
            evaluationSuiteId: skill.evaluationSuiteId,
            deliveryBindings,
            permissions: {
                author: editor && !reviewer,
                triage: editor,
                freezeEvaluation: project.status !== 'archived' && reviewer && actor.userId !== skill.maintainerId
            }
        }
    }
    async readFile(raw: { skillId: string; path: string; expectedRevision: number }) {
        const input = validate(skillReadFileSchema, raw)
        const skill = await this.governance.get(input.skillId)
        if (skill.revision !== input.expectedRevision) throw skillGovernanceError('skill_draft_revision_conflict')
        if (!skill.draftSnapshotId) throw skillGovernanceError('skill_snapshot_not_found')
        const { bundle } = await this.governance.snapshot(skill.id, skill.draftSnapshotId)
        const file = bundle.manifest.files.find((file) => file.path === input.path)
        if (!file) throw skillGovernanceError('skill_file_not_found')
        const bytes = bundle.files.get(input.path)
        if (!bytes) throw skillGovernanceError('skill_snapshot_manifest_mismatch')
        if (file.size > 128 * 1024 || bytes.length > 128 * 1024)
            throw skillGovernanceError('skill_file_too_large_for_tool')
        const content = bytes.toString('utf8')
        if (!Buffer.from(content, 'utf8').equals(bytes) || content.includes('\0'))
            throw skillGovernanceError('skill_text_file_required')
        return { path: input.path, content, sha256: file.sha256, revision: skill.revision }
    }
    requests(skillId: string, raw: SkillPageInput) {
        const id = validate(managedSkillIdSchema, skillId),
            input = validate(skillPageSchema, raw)
        return this.improvement.skillRequests(id, input.page, input.pageSize)
    }
    triage(requestId: string, input: SkillTriageInput) {
        return this.improvement.triage(validate(managedSkillIdSchema, requestId), validate(skillTriageSchema, input))
    }
    author(skillId: string, input: AuthorManagedSkill) {
        return this.improvement.author(
            validate(managedSkillIdSchema, skillId),
            validate(authorManagedSkillSchema, input)
        )
    }
    async submit(skillId: string, input: SubmitSkillChange) {
        const change = await this.commands.execute(
            new SubmitSkillChangeCommand(
                validate(managedSkillIdSchema, skillId),
                validate(submitSkillChangeSchema, input)
            )
        )
        return { changeId: change.changeId, status: change.status }
    }
    mine(raw: SkillPageInput) {
        const input = validate(skillPageSchema, raw)
        return this.requestsService.mine(input.page, input.pageSize)
    }
    recentReads(projectId: string) {
        return this.improvement.recentReads(validate(managedSkillIdSchema, projectId))
    }
    feedback(input: SkillFeedbackInput) {
        return this.improvement.submitFeedback(validate(skillFeedbackInputSchema, input))
    }
    choose(requestId: string, input: SkillAdoptionChoiceInput) {
        return this.requestsService.choose(
            validate(managedSkillIdSchema, requestId),
            validate(skillAdoptionChoiceSchema, input)
        )
    }
    verificationExecutions(requestId: string) {
        return this.requestsService.verificationExecutions(validate(managedSkillIdSchema, requestId))
    }
    verify(requestId: string, input: SkillVerificationInput) {
        return this.requestsService.verify(
            validate(managedSkillIdSchema, requestId),
            validate(skillVerificationSchema, input)
        )
    }
}

// Workbench discovery is advisory, not a grant. Each mutation re-enters the
// existing governance policy with the current authenticated human identity.
import { Injectable, ForbiddenException } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { In, IsNull, Repository } from 'typeorm'
import { z } from 'zod/v3'
import { User } from '@xpert-ai/server-core'
import {
    SKILL_ENGINEERING_PROJECT_TYPE,
    UserType,
    registerManagedSkillSchema,
    skillEvaluationSuiteSchema,
    type RegisterManagedSkill,
    type SkillEvaluationSuiteInput,
    type SkillRegistrationOptions
} from '@xpert-ai/contracts'
import {
    RequestContext,
    SkillEngineeringManagementRuntimeCapability,
    type SkillEngineeringManagementApi
} from '@xpert-ai/plugin-sdk'
import { RuntimeCapabilityProvider } from '../../shared/runtime'
import { SkillRepository } from '../../skill-repository/skill-repository.entity'
import { SkillSourceVersionControlService } from '../../skill-repository/version-control/skill-source-version-control.service'
import { XpertProjectAccessService } from '../../xpert-project/services/project-access.service'
import { XpertProjectMembership } from '../../xpert-project/entities/project-membership.entity'
import { SkillGovernanceService } from './skill-governance.service'
import { FreezeSkillEvaluationSuiteCommand } from './commands/index'
import { managedSkillIdSchema } from './skill-governance.schema'
import { skillGovernanceError } from './skill-governance.errors'

@Injectable()
@RuntimeCapabilityProvider(SkillEngineeringManagementRuntimeCapability)
export class SkillManagementRuntimeService implements SkillEngineeringManagementApi {
    constructor(
        private readonly governance: SkillGovernanceService,
        private readonly commands: CommandBus,
        private readonly projects: XpertProjectAccessService,
        private readonly sources: SkillSourceVersionControlService,
        @InjectRepository(SkillRepository) private readonly repositories: Repository<SkillRepository>,
        @InjectRepository(XpertProjectMembership) private readonly members: Repository<XpertProjectMembership>,
        @InjectRepository(User) private readonly users: Repository<User>
    ) {}

    async registrationOptions(rawProjectId: string): Promise<SkillRegistrationOptions> {
        const projectId = validate(managedSkillIdSchema, rawProjectId)
        const actor = this.human(),
            scope = { tenantId: actor.tenantId, organizationId: actor.organizationId }
        const { project } = await this.projects.assertCanManage(projectId)
        if (
            project.applicationKey !== SKILL_ENGINEERING_PROJECT_TYPE.applicationKey ||
            project.projectTypeKey !== SKILL_ENGINEERING_PROJECT_TYPE.projectTypeKey
        )
            throw skillGovernanceError('skill_engineering_project_required')
        const [repositories, members, existing] = await Promise.all([
            this.repositories.find({
                where: [scope, { tenantId: scope.tenantId, organizationId: IsNull() }],
                select: { id: true, name: true, provider: true },
                loadEagerRelations: false,
                order: { name: 'ASC', id: 'ASC' }
            }),
            this.members.find({
                where: { ...scope, projectId, removedAt: IsNull() },
                select: { userId: true },
                loadEagerRelations: false
            }),
            this.governance.skills.findOne({
                where: { ...scope, engineeringProjectId: projectId },
                select: { id: true }
            })
        ])
        const reviewerIds = [...new Set([project.ownerId, ...members.map(({ userId }) => userId)])].filter(
            (id) => id && id !== actor.userId
        )
        const reviewers = reviewerIds.length
            ? await this.users.find({
                  where: { tenantId: scope.tenantId, id: In(reviewerIds), type: UserType.USER, isActive: true },
                  select: { id: true, firstName: true, lastName: true, username: true },
                  loadEagerRelations: false,
                  order: { firstName: 'ASC', lastName: 'ASC', username: 'ASC', id: 'ASC' }
              })
            : []
        return {
            project: { id: project.id, name: project.name },
            existingSkillId: existing?.id ?? null,
            repositories: repositories
                .filter(({ provider }) => {
                    const support = this.sources.capabilities(provider)
                    return (
                        support.readRevision &&
                        support.writeCandidate &&
                        support.changeRequests &&
                        support.publicationReachability
                    )
                })
                .map(({ id, name }) => ({ id, name })),
            reviewers: reviewers.map((user) => ({
                id: user.id,
                name: [user.firstName, user.lastName].filter(Boolean).join(' ') || user.username || user.id
            }))
        }
    }

    async register(raw: RegisterManagedSkill) {
        const input = validate(registerManagedSkillSchema, raw)
        this.human()
        return this.governance.register(input)
    }

    async freezeEvaluation(rawSkillId: string, raw: SkillEvaluationSuiteInput, projectId?: string) {
        const skillId = validate(managedSkillIdSchema, rawSkillId)
        const input = validate(skillEvaluationSuiteSchema, raw)
        this.human()
        if (
            projectId !== undefined &&
            (await this.governance.get(skillId, 'manage')).engineeringProjectId !== projectId
        )
            throw new ForbiddenException()
        return this.commands.execute(new FreezeSkillEvaluationSuiteCommand(skillId, input))
    }

    private human() {
        const actor = this.governance.identity(),
            user = RequestContext.currentUser()
        if (user?.id !== actor.userId || user.type !== UserType.USER || user.isActive === false)
            throw skillGovernanceError('skill_management_human_required')
        return actor
    }
}

function validate<T>(schema: z.ZodType<T>, input: unknown): T {
    const parsed = schema.safeParse(input)
    if (!parsed.success) throw skillGovernanceError('skill_request_invalid')
    return parsed.data
}

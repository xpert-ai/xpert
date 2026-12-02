import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { XpertProject } from '../../xpert-project/entities/project.entity'
import { XpertProjectMembership } from '../../xpert-project/entities/project-membership.entity'
import { XpertProjectAccessModule } from '../../xpert-project/project-access.module'
import { SkillRepositoryModule } from '../../skill-repository/skill-repository.module'
import { SkillSnapshotStoreModule } from './snapshot-store.module'
import { ManagedSkill, ManagedSkillSnapshot } from './skill-governance.entities'
import { SkillGitSourceService } from './skill-git-source.service'
import { SkillGovernanceService } from './skill-governance.service'
import { SkillGovernanceController } from './skill-governance.controller'

@Module({
    imports: [
        XpertProjectAccessModule,
        SkillRepositoryModule,
        SkillSnapshotStoreModule,
        TypeOrmModule.forFeature([ManagedSkill, ManagedSkillSnapshot, XpertProject, XpertProjectMembership])
    ],
    controllers: [SkillGovernanceController],
    providers: [SkillGitSourceService, SkillGovernanceService],
    exports: [SkillGovernanceService]
})
export class SkillGovernanceModule {}

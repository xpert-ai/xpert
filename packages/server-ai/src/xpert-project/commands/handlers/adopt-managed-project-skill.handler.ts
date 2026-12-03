import { ProjectManagedSkillStore } from '../../services/project-managed-skill.store'
import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs'
import { AdoptManagedProjectSkillCommand } from '../adopt-managed-project-skill.command'
import { XpertProjectContentService } from '../../services/project-content.service'
import { XpertProjectAccessService } from '../../services/project-access.service'
import { adoptManagedProjectSkill } from '../../services/project-managed-skills'
import { projectSkillSummary } from '../../services/project-skill-summary'

@CommandHandler(AdoptManagedProjectSkillCommand)
export class AdoptManagedProjectSkillHandler implements ICommandHandler<AdoptManagedProjectSkillCommand> {
    constructor(
        private readonly access: XpertProjectAccessService,
        private readonly content: XpertProjectContentService,
        private readonly store: ProjectManagedSkillStore
    ) {}

    async execute({ projectId, input }: AdoptManagedProjectSkillCommand) {
        const { project } = await this.access.assertCanEdit(projectId)
        const volume = await this.content.initialize(project)
        return projectSkillSummary(await adoptManagedProjectSkill(volume, input, this.store))
    }
}

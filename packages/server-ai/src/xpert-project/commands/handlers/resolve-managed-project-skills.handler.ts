import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs'
import { dirname } from 'node:path'
import { ResolveManagedProjectSkillsCommand } from '../resolve-managed-project-skills.command'
import { XpertProjectContentService } from '../../services/project-content.service'
import { XpertProjectAccessService } from '../../services/project-access.service'
import { ProjectManagedSkillStore } from '../../services/project-managed-skill.store'
import { verifyManagedProjectSkill } from '../../services/project-managed-skills'
import { PROJECT_SKILL_MANIFEST_PATH, readProjectSkillManifest } from '../../../shared/volume/project-skill-manifest'
import { withWorkspaceLock } from '../../../shared/volume/workspace-storage-lock'
import { projectSkillSummary } from '../../services/project-skill-summary'

@CommandHandler(ResolveManagedProjectSkillsCommand)
export class ResolveManagedProjectSkillsHandler implements ICommandHandler<ResolveManagedProjectSkillsCommand> {
    constructor(
        private readonly access: XpertProjectAccessService,
        private readonly content: XpertProjectContentService,
        private readonly store: ProjectManagedSkillStore
    ) {}

    async execute({ projectId, executionId, skillIds }: ResolveManagedProjectSkillsCommand) {
        const { project } = await this.access.assertCanUse(projectId)
        const volume = await this.content.initialize(project)
        return withWorkspaceLock(
            volume.path(PROJECT_SKILL_MANIFEST_PATH),
            async () => {
                const manifest = await readProjectSkillManifest(volume.serverRoot)
                const selected = manifest.items.filter(
                    (skill) => skill.enabled && skill.source === 'managed' && (!skillIds || skillIds.includes(skill.id))
                )
                for (const skill of selected) {
                    const bundle = await this.store.readPackage(projectId, skill.managedVersion!)
                    await verifyManagedProjectSkill(volume, skill.managedVersion!, bundle)
                }
                const skills = selected.map(projectSkillSummary)
                await this.store.recordExecution(projectId, executionId, skills)
                return skills.map((skill) => ({ ...skill, localPath: dirname(volume.path(skill.path)) }))
            },
            5000
        )
    }
}

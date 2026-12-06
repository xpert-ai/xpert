import { BadRequestException } from '@nestjs/common'
import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs'
import { t } from 'i18next'
import { z } from 'zod/v3'
import { ReadManagedExecutionSkillsCommand } from '../read-managed-execution-skills.command'
import { ProjectManagedSkillStore } from '../../services/project-managed-skill.store'
import { XpertProjectAccessService } from '../../services/project-access.service'

@CommandHandler(ReadManagedExecutionSkillsCommand)
export class ReadManagedExecutionSkillsHandler implements ICommandHandler<ReadManagedExecutionSkillsCommand> {
    constructor(
        private readonly access: XpertProjectAccessService,
        private readonly store: ProjectManagedSkillStore
    ) {}

    async execute({ projectId, executionId }: ReadManagedExecutionSkillsCommand) {
        await this.access.assertCanRead(projectId)
        if (!z.string().uuid().safeParse(executionId).success)
            throw new BadRequestException(
                t('server-ai:Error.skill_execution_id_invalid', {
                    defaultValue: 'A valid host execution ID is required.'
                })
            )
        return this.store.readExecution(projectId, executionId)
    }
}

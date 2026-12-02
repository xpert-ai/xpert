import { Body, Controller, Param, Post } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { ZodValidationPipe } from '@xpert-ai/server-core'
import { skillEvaluationSuiteSchema, submitSkillChangeSchema } from '@xpert-ai/contracts'
import { z } from 'zod/v3'
import { FreezeSkillEvaluationSuiteCommand, SubmitSkillChangeCommand } from './commands/index'
import { managedSkillIdSchema } from './skill-governance.schema'
import { skillGovernanceError } from './skill-governance.errors'

const validate = <T>(schema: z.ZodType<T>) =>
    new ZodValidationPipe(schema, () => skillGovernanceError('skill_request_invalid'))

@Controller('skills/governance')
export class SkillEvaluationController {
    constructor(private readonly commands: CommandBus) {}

    @Post(':id/changes')
    submit(
        @Param('id', validate(managedSkillIdSchema)) id: string,
        @Body(validate(submitSkillChangeSchema)) body: z.output<typeof submitSkillChangeSchema>
    ) {
        return this.commands.execute(new SubmitSkillChangeCommand(id, body))
    }

    @Post(':id/evaluation-suites')
    freeze(
        @Param('id', validate(managedSkillIdSchema)) id: string,
        @Body(validate(skillEvaluationSuiteSchema)) body: z.output<typeof skillEvaluationSuiteSchema>
    ) {
        return this.commands.execute(new FreezeSkillEvaluationSuiteCommand(id, body))
    }
}

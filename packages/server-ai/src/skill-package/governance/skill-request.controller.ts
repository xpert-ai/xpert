import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { ZodValidationPipe } from '@xpert-ai/server-core'
import { adoptManagedSkillSchema, skillAdoptionChoiceSchema, skillVerificationSchema } from '@xpert-ai/contracts'
import { z } from 'zod/v3'
import { AdoptSkillVersionCommand } from './commands/index'
import { SkillRequestService } from './skill-request.service'
import { managedSkillIdSchema, skillRequestPageSchema } from './skill-governance.schema'
import { skillGovernanceError } from './skill-governance.errors'

const validate = <T>(schema: z.ZodType<T>) =>
    new ZodValidationPipe(schema, () => skillGovernanceError('skill_request_invalid'))

@Controller('skills/governance')
export class SkillRequestController {
    constructor(
        private readonly service: SkillRequestService,
        private readonly commands: CommandBus
    ) {}

    @Get('requests/mine')
    mine(@Query(validate(skillRequestPageSchema)) query: z.output<typeof skillRequestPageSchema>) {
        return this.service.mine(query.page, query.pageSize)
    }

    @Post('requests/:requestId/choice')
    choose(
        @Param('requestId', validate(managedSkillIdSchema)) id: string,
        @Body(validate(skillAdoptionChoiceSchema)) body: z.output<typeof skillAdoptionChoiceSchema>
    ) {
        return this.service.choose(id, body)
    }

    @Get('requests/:requestId/verification-executions')
    verificationExecutions(@Param('requestId', validate(managedSkillIdSchema)) id: string) {
        return this.service.verificationExecutions(id)
    }

    @Post('requests/:requestId/verify')
    verify(
        @Param('requestId', validate(managedSkillIdSchema)) id: string,
        @Body(validate(skillVerificationSchema)) body: z.output<typeof skillVerificationSchema>
    ) {
        return this.service.verify(id, body)
    }

    @Post(':id/adopt')
    adopt(
        @Param('id', validate(managedSkillIdSchema)) id: string,
        @Body(validate(adoptManagedSkillSchema)) body: z.output<typeof adoptManagedSkillSchema>
    ) {
        return this.commands.execute(new AdoptSkillVersionCommand(id, body))
    }
}

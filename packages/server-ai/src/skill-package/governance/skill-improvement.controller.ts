import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common'
import { ZodValidationPipe } from '@xpert-ai/server-core'
import { authorManagedSkillSchema, skillFeedbackInputSchema, skillTriageSchema } from '@xpert-ai/contracts'
import { z } from 'zod/v3'
import { SkillImprovementService } from './skill-improvement.service'
import { managedSkillIdSchema, skillRequestPageSchema } from './skill-governance.schema'
import { skillGovernanceError } from './skill-governance.errors'

const validate = <T>(schema: z.ZodType<T>) =>
    new ZodValidationPipe(schema, () => skillGovernanceError('skill_request_invalid'))
@Controller('skills/governance')
export class SkillImprovementController {
    constructor(private readonly service: SkillImprovementService) {}

    @Get('reads/:projectId')
    reads(@Param('projectId', validate(managedSkillIdSchema)) projectId: string) {
        return this.service.recentReads(projectId)
    }

    @Post('requests')
    feedback(@Body(validate(skillFeedbackInputSchema)) body: z.output<typeof skillFeedbackInputSchema>) {
        return this.service.submitFeedback(body)
    }

    @Post('requests/:requestId/triage')
    triage(
        @Param('requestId', validate(managedSkillIdSchema)) id: string,
        @Body(validate(skillTriageSchema)) body: z.output<typeof skillTriageSchema>
    ) {
        return this.service.triage(id, body)
    }

    @Get(':id/requests')
    requests(
        @Param('id', validate(managedSkillIdSchema)) id: string,
        @Query(validate(skillRequestPageSchema)) query: z.output<typeof skillRequestPageSchema>
    ) {
        return this.service.skillRequests(id, query.page, query.pageSize)
    }

    @Post(':id/author')
    author(
        @Param('id', validate(managedSkillIdSchema)) id: string,
        @Body(validate(authorManagedSkillSchema)) body: z.output<typeof authorManagedSkillSchema>
    ) {
        return this.service.author(id, body)
    }
}

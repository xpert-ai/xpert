import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common'
import { ZodValidationPipe } from '@xpert-ai/server-core'
import { z } from 'zod/v3'
import { SkillGovernanceService } from './skill-governance.service'
import { managedSkillIdSchema, managedSkillCatalogSchema, registerManagedSkillSchema } from './skill-governance.schema'
import { skillGovernanceError } from './skill-governance.errors'

const validate = <T>(schema: z.ZodType<T>) =>
    new ZodValidationPipe(schema, () => skillGovernanceError('skill_request_invalid'))

@Controller('skills/governance')
export class SkillGovernanceController {
    constructor(private readonly service: SkillGovernanceService) {}

    @Get()
    list(@Query(validate(managedSkillCatalogSchema)) query: z.output<typeof managedSkillCatalogSchema>) {
        return this.service.catalog(query)
    }

    @Post()
    register(@Body(validate(registerManagedSkillSchema)) body: z.output<typeof registerManagedSkillSchema>) {
        return this.service.register(body)
    }

    @Get(':id')
    async get(@Param('id', validate(managedSkillIdSchema)) id: string) {
        return this.service.summary(await this.service.get(id))
    }
}

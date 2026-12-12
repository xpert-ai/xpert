import { BadRequestException, Body, Controller, Get, Post, Put } from '@nestjs/common'
import { ZodValidationPipe } from '@xpert-ai/server-core'
import { t } from 'i18next'
import { z } from 'zod/v3'
import { OrganizationOnboardingService } from './organization-onboarding.service'
import {
    deferOnboardingSchema,
    onboardingRevisionSchema,
    saveOrganizationOnboardingSchema,
    savePersonalOnboardingSchema
} from './organization-onboarding.schema'

const invalid = () => new BadRequestException(t('server-ai:Error.EntryOnboardingInvalidInput'))

@Controller('organization-onboarding')
export class OrganizationOnboardingController {
    constructor(private readonly onboarding: OrganizationOnboardingService) {}

    @Get()
    context() {
        return this.onboarding.context()
    }

    @Put('progress')
    save(
        @Body(new ZodValidationPipe(saveOrganizationOnboardingSchema, invalid))
        input: z.output<typeof saveOrganizationOnboardingSchema>
    ) {
        return this.onboarding.saveApplications(input)
    }

    @Post('complete')
    complete(
        @Body(new ZodValidationPipe(onboardingRevisionSchema, invalid)) input: z.output<typeof onboardingRevisionSchema>
    ) {
        return this.onboarding.completeApplications(input.revision)
    }

    @Put('personal')
    personal(
        @Body(new ZodValidationPipe(savePersonalOnboardingSchema, invalid))
        input: z.output<typeof savePersonalOnboardingSchema>
    ) {
        return this.onboarding.savePersonal(input)
    }

    @Post('defer')
    defer(@Body(new ZodValidationPipe(deferOnboardingSchema, invalid)) input: z.output<typeof deferOnboardingSchema>) {
        return this.onboarding.defer(input.task, input.deferred)
    }
}

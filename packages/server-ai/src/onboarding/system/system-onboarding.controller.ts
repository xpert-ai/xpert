import { Controller, Get, Post } from '@nestjs/common'
import { SystemOnboardingService } from './system-onboarding.service'

@Controller('system/setup/onboarding')
export class SystemOnboardingController {
    constructor(private readonly onboarding: SystemOnboardingService) {}

    @Get()
    progress() {
        return this.onboarding.progress()
    }

    @Post('model-complete')
    completeModel() {
        return this.onboarding.completeModel()
    }

    @Post('finish')
    finish() {
        return this.onboarding.finish()
    }
}

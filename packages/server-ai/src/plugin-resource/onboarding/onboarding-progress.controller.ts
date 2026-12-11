import { Controller, Get, Post } from '@nestjs/common'
import { OnboardingProgressService } from './onboarding-progress.service'

@Controller('system/setup/onboarding')
export class OnboardingProgressController {
    constructor(private readonly onboarding: OnboardingProgressService) {}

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

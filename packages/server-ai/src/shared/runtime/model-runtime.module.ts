import { forwardRef, Module } from '@nestjs/common'
import { CqrsModule } from '@nestjs/cqrs'
import { CopilotModule } from '../../copilot/copilot.module'
import { CopilotUsageModule } from '../../copilot-usage'
import { ModelRuntimeService } from './model-runtime.service'

@Module({
    imports: [CqrsModule, forwardRef(() => CopilotModule), CopilotUsageModule],
    providers: [ModelRuntimeService],
    exports: [ModelRuntimeService]
})
export class ModelRuntimeModule {}

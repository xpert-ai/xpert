import type { ManagedModelInvocation } from '../../model-access/queries/index'
import { AiModelTypeEnum, ICopilot } from '@xpert-ai/contracts'
import { ICommand } from '@nestjs/cqrs'

export class CopilotCheckLimitCommand implements ICommand {
    static readonly type = '[Copilot] Check limit'

    constructor(
        public readonly input: {
            tenantId: string
            organizationId?: string
            userId: string
            invocation?: ManagedModelInvocation
            xpertId?: string
            copilot?: ICopilot
            model: string
            modelType: AiModelTypeEnum
        }
    ) {}
}

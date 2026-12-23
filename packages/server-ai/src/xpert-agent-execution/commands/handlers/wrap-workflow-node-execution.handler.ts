import { CommandHandler, ICommandHandler } from '@nestjs/cqrs'
import { WrapWorkflowNodeExecutionCommand } from '@xpert-ai/plugin-sdk'
import { ModelRuntimeService } from '../../../shared/runtime/model-runtime.service'

@CommandHandler(WrapWorkflowNodeExecutionCommand)
export class WrapWorkflowNodeExecutionHandler implements ICommandHandler<WrapWorkflowNodeExecutionCommand> {
    constructor(private readonly modelRuntime: ModelRuntimeService) {}

    public async execute(command: WrapWorkflowNodeExecutionCommand): Promise<void> {
        return await this.modelRuntime.wrapWorkflowNodeExecution(command.fuc, command.params)
    }
}

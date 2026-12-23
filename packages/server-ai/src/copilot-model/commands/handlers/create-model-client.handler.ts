import { CommandHandler, ICommandHandler } from '@nestjs/cqrs'
import { CreateModelClientCommand } from '@xpert-ai/plugin-sdk'
import { ModelRuntimeService } from '../../../shared/runtime/model-runtime.service'

@CommandHandler(CreateModelClientCommand)
export class CreateModelClientHandler implements ICommandHandler<CreateModelClientCommand> {
    constructor(private readonly modelRuntime: ModelRuntimeService) {}

    public async execute(command: CreateModelClientCommand) {
        return this.modelRuntime.createModelClient(command.copilotModel, command.options)
    }
}

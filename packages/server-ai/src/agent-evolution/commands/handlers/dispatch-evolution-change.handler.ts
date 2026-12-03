import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs'
import { EvolutionChangeService } from '../../changes/change.service'
import { DispatchEvolutionChangeCommand } from '../index'

@CommandHandler(DispatchEvolutionChangeCommand)
export class DispatchEvolutionChangeHandler implements ICommandHandler<DispatchEvolutionChangeCommand> {
    constructor(private readonly changes: EvolutionChangeService) {}
    execute({ input }: DispatchEvolutionChangeCommand) {
        return this.changes.dispatchPrepared(input)
    }
}

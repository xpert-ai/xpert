import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs'
import { EvolutionChangeService } from '../../changes/change.service'
import { PrepareEvolutionChangeCommand } from '../index'

@CommandHandler(PrepareEvolutionChangeCommand)
export class PrepareEvolutionChangeHandler implements ICommandHandler<PrepareEvolutionChangeCommand> {
    constructor(private readonly changes: EvolutionChangeService) {}
    execute({ input, manager }: PrepareEvolutionChangeCommand) {
        return this.changes.prepare(input, { manager, defer: true })
    }
}

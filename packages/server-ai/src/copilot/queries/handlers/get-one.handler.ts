import { ICopilot } from '@xpert-ai/contracts'
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { Copilot } from '../../copilot.entity'
import { assertProviderAccess } from '../../provider-access'
import { CopilotGetOneQuery } from '../get-one.query'

@QueryHandler(CopilotGetOneQuery)
export class CopilotGetOneHandler implements IQueryHandler<CopilotGetOneQuery> {
    constructor(
        @InjectRepository(Copilot)
        private readonly repository: Repository<Copilot>
    ) {}

    public async execute(command: CopilotGetOneQuery): Promise<ICopilot> {
        const tenantId = command.tenantId
        const copilot = await this.repository.findOne({
            where: { id: command.id, tenantId },
            relations: command.relations
        })
        if (copilot) assertProviderAccess(copilot)
        return copilot
    }
}

import { assertRoleBinding, roleSnapshots } from '../../../copilot/llm-defaults'
import { findDefaultLlmSelection } from '../../../copilot/llm-selection'
import { AiModelTypeEnum, XpertTypeEnum, DefaultModelRole } from '@xpert-ai/contracts'
import { Logger } from '@nestjs/common'
import { CommandHandler, ICommandHandler, QueryBus } from '@nestjs/cqrs'
import { FindCopilotModelsQuery } from '../../../copilot/queries'
import { syncPrimaryAgentModelWithTeamSelection } from '../../shared/index'
import { Xpert } from '../../xpert.entity'
import { XpertService } from '../../xpert.service'
import { XpertCreateCommand } from '../create.command'

@CommandHandler(XpertCreateCommand)
export class XpertCreateHandler implements ICommandHandler<XpertCreateCommand> {
    readonly #logger = new Logger(XpertCreateHandler.name)

    constructor(
        private readonly roleService: XpertService,
        private readonly queryBus: QueryBus
    ) {}

    public async execute(command: XpertCreateCommand): Promise<Xpert> {
        const entity = command.input
        const result = await this.roleService.findOneOrFailByWhereOptions({ name: entity.name })
        if (result.success) {
            throw new Error(`Xpert with name ${entity.name} already exists`)
        }

        const availableLlmCopilots = await this.queryBus.execute(new FindCopilotModelsQuery(AiModelTypeEnum.LLM))
        if (
            entity.type === XpertTypeEnum.Agent &&
            !entity.options?.modelSelection?.defaultModelRole &&
            !entity.copilotModel &&
            !entity.copilotModelId &&
            !entity.agent?.copilotModel &&
            !entity.agent?.copilotModelId &&
            !entity.agent?.options?.hidden &&
            findDefaultLlmSelection(availableLlmCopilots)
        ) {
            entity.options = {
                ...entity.options,
                modelSelection: {
                    allowedModels: entity.options?.modelSelection?.allowedModels ?? [],
                    defaultModelRole: DefaultModelRole.Primary
                }
            }
        }
        const role = entity.options?.modelSelection?.defaultModelRole
        assertRoleBinding(role, entity.copilotModel)
        assertRoleBinding(role, entity.agent?.copilotModel)
        if (role) roleSnapshots(availableLlmCopilots, [role])
        syncPrimaryAgentModelWithTeamSelection(entity, availableLlmCopilots)

        return await this.roleService.create(entity)
    }
}

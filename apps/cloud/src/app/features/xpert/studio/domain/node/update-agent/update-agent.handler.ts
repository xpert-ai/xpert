import { IHandler } from '@foblex/mediator'
import { UpdateAgentRequest } from './update-agent.request'
import { Store, StoreDef } from '@ngneat/elf'
import { IStudioStore } from '../../types'
import { IXpertAgent } from '../../../../../../@core/types'

export class UpdateAgentHandler implements IHandler<UpdateAgentRequest> {
  constructor(private store: Store<StoreDef, IStudioStore>) {}

  public handle(request: UpdateAgentRequest): void {
    this.store.update((state) => {
      const draft = structuredClone(state.draft)
      const node = draft.nodes.find((item) => item.key === request.key)
      if (!node) {
        throw new Error(`Xpert with key ${request.key} not found`)
      }

      node.entity = {
        ...(node.entity as IXpertAgent),
        ...request.entity
      }
      if (node.type === 'agent' && node.key === draft.team.agent?.key && request.entity.copilotModel !== undefined) {
        const role = request.entity.options?.defaultModelRole
        const selection = draft.team.options?.modelSelection
        if (role || selection?.defaultModelRole || request.entity.copilotModel) {
          draft.team.options = {
            ...draft.team.options,
            modelSelection: { ...selection, allowedModels: selection?.allowedModels ?? [], defaultModelRole: role }
          }
          draft.team.copilotModel = request.entity.copilotModel
          draft.team.copilotModelId = null
          node.entity.copilotModelId = null
          if (node.entity.options) delete node.entity.options.defaultModelRole
          draft.team.agent = { ...draft.team.agent, copilotModel: request.entity.copilotModel, copilotModelId: null }
        }
      }
      return {
        draft
      }
    })
  }
}

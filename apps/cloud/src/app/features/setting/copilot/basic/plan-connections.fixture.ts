import {
  AiModelTypeEnum,
  IModelAccessCatalogItem,
  ModelAccessChannelEnum,
  ModelAccessOwnershipScopeEnum,
  ModelAccessSourceEnum
} from '@xpert-ai/contracts'

export const planModel: IModelAccessCatalogItem = {
  key: 'tenant-chat',
  channel: ModelAccessChannelEnum.Xpert,
  copilotId: 'tenant-connection',
  copilotModelId: 'chat',
  copilotName: 'Shared connection',
  provider: 'provider',
  modelType: AiModelTypeEnum.LLM,
  model: 'chat',
  ownershipScope: ModelAccessOwnershipScopeEnum.Tenant,
  accessSource: ModelAccessSourceEnum.Plan,
  planIncluded: true,
  allowed: true,
  requestable: false
}

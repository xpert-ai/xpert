import { IModelAccessCatalogItem, ModelAccessChannelEnum, ModelAccessOwnershipScopeEnum } from '@xpert-ai/contracts'

/** Read-only connection metadata from the current account's model catalog. */
export interface ReadOnlyProviderConnection {
  id: string
  name: string
  provider: string
  models: IModelAccessCatalogItem[]
  availableCount: number
}

export function catalogModelAvailable(item: IModelAccessCatalogItem): boolean {
  return item.allowed && !item.unavailableReason
}

export function groupReadOnlyConnections(
  items: IModelAccessCatalogItem[],
  canEditShared: boolean
): ReadOnlyProviderConnection[] {
  const groups = new Map<string, ReadOnlyProviderConnection>()
  for (const item of items) {
    if (item.channel !== ModelAccessChannelEnum.Xpert) continue
    if (item.ownershipScope === ModelAccessOwnershipScopeEnum.Organization && canEditShared) continue
    if (!item.allowed && !(item.ownershipScope === ModelAccessOwnershipScopeEnum.Tenant && item.planIncluded)) continue
    const key = JSON.stringify([item.provider, item.copilotId])
    let connection = groups.get(key)
    if (!connection) {
      connection = {
        id: item.copilotId,
        name: item.copilotName || item.provider,
        provider: item.provider,
        models: [],
        availableCount: 0
      }
      groups.set(key, connection)
    }
    if (connection.models.some((model) => model.key === item.key)) continue
    connection.models.push(item)
    if (catalogModelAvailable(item)) connection.availableCount++
  }
  return [...groups.values()]
}

export function connectionMatches(connection: ReadOnlyProviderConnection, query: string): boolean {
  return [
    connection.name,
    connection.provider,
    ...connection.models.flatMap((model) => [
      model.model,
      model.modelLabel?.en_US,
      model.modelLabel?.zh_Hans,
      model.providerLabel?.en_US,
      model.providerLabel?.zh_Hans
    ])
  ].some((value) => value?.toLowerCase().includes(query))
}

import { IModelAccessCatalogItem, ModelAccessOwnershipScopeEnum } from '@xpert-ai/contracts'

/** Read-only connection metadata from the current account's membership catalog. */
export interface PlanProviderConnection {
  id: string
  name: string
  provider: string
  models: IModelAccessCatalogItem[]
  availableCount: number
}

export function planModelAvailable(item: IModelAccessCatalogItem): boolean {
  return item.allowed && !item.unavailableReason
}

export function groupPlanConnections(items: IModelAccessCatalogItem[]): PlanProviderConnection[] {
  const groups = new Map<string, PlanProviderConnection>()
  for (const item of items) {
    if (item.ownershipScope !== ModelAccessOwnershipScopeEnum.Tenant || !item.planIncluded) continue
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
    if (planModelAvailable(item)) connection.availableCount++
  }
  return [...groups.values()]
}

export function planConnectionMatches(connection: PlanProviderConnection, query: string): boolean {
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

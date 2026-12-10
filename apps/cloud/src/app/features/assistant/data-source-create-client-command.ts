import { ViewClientCommandRegistry } from '../../@shared/view-extension/view-client-command-registry.service'

type ConnectionCreationOptions = {
  canCreate: () => boolean
  create: (typeId?: string) => Promise<{ id?: string } | undefined>
  listTypes?: () => Promise<Array<{ id: string; name: string; type?: string; protocol?: string }>>
  edit?: (id: string) => Promise<boolean | undefined>
}

export function registerDataSourceCreateCommand(
  registry: ViewClientCommandRegistry,
  options: ConnectionCreationOptions
) {
  const unregisterCreate = registry.register('platform.data-source.create', async (payload) => {
    if (!options.canCreate()) {
      return { success: false, code: 'forbidden', message: 'Data source edit permission is required.' }
    }
    if (
      !payload ||
      typeof payload !== 'object' ||
      Array.isArray(payload) ||
      Object.keys(payload).some((key) => key !== 'typeId') ||
      ('typeId' in payload &&
        (typeof payload.typeId !== 'string' ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload.typeId)))
    ) {
      return { success: false, code: 'invalid_payload', message: 'An optional data source type id is required.' }
    }
    const source = await options.create(
      'typeId' in payload && typeof payload.typeId === 'string' ? payload.typeId : undefined
    )
    // Never return credentials or the data source options to the plugin iframe.
    return source?.id
      ? { success: true, status: 'created', dataSourceId: source.id }
      : { success: true, status: 'cancelled' }
  })
  const listTypes = options.listTypes
  const unregisterTypes =
    listTypes &&
    registry.register('platform.data-source.types', async () => {
      if (!options.canCreate())
        return { success: false, code: 'forbidden', message: 'Data source edit permission is required.' }
      const items = await listTypes()
      if (!options.canCreate())
        return { success: false, code: 'forbidden', message: 'Data source edit permission is required.' }
      return {
        success: true,
        items: items.map(({ id, name, type, protocol }) => ({
          id,
          name,
          ...(type ? { type } : {}),
          ...(protocol ? { protocol } : {})
        }))
      }
    })
  const edit = options.edit
  const unregisterEdit =
    edit &&
    registry.register('platform.data-source.edit', async (payload) => {
      if (!options.canCreate()) {
        return { success: false, code: 'forbidden', message: 'Data source edit permission is required.' }
      }
      if (
        !payload ||
        typeof payload !== 'object' ||
        !('dataSourceId' in payload) ||
        typeof payload.dataSourceId !== 'string' ||
        Object.keys(payload).length !== 1 ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload.dataSourceId)
      ) {
        return { success: false, code: 'invalid_payload', message: 'A data source id is required.' }
      }
      const saved = await edit(payload.dataSourceId)
      return saved
        ? { success: true, status: 'updated', dataSourceId: payload.dataSourceId }
        : { success: true, status: 'cancelled' }
    })
  return () => {
    unregisterCreate()
    unregisterEdit?.()
    unregisterTypes?.()
  }
}

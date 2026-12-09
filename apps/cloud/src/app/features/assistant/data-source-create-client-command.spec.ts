import {
  ViewClientCommandContext,
  ViewClientCommandRegistry
} from '../../@shared/view-extension/view-client-command-registry.service'
import { registerDataSourceCreateCommand } from './data-source-create-client-command'

const context: ViewClientCommandContext = {
  hostType: 'agent',
  hostId: 'assistant-1',
  viewKey: 'data-workbench',
  manifest: {
    key: 'data-workbench',
    title: { en_US: 'Data Workbench' },
    hostType: 'agent',
    slot: 'workbench.fixed',
    source: { provider: 'data-workbench', plugin: 'example-data-plugin' },
    view: {
      type: 'remote_component',
      runtime: 'react',
      protocolVersion: 1,
      component: { isolation: 'iframe', entry: 'main' }
    },
    dataSource: { mode: 'platform' }
  }
}

describe('Platform data source creation command', () => {
  it('forwards the selected type and rejects extra connection configuration', async () => {
    const registry = new ViewClientCommandRegistry(),
      typeId = '80c3f8c2-1f86-40df-b94c-70263d6d9991'
    const create = jest.fn(async () => ({ id: 'source-1' }))
    registerDataSourceCreateCommand(registry, { canCreate: () => true, create })
    await expect(registry.execute('platform.data-source.create', { typeId }, context)).resolves.toMatchObject({
      status: 'created'
    })
    expect(create).toHaveBeenCalledWith(typeId)
    for (const payload of [{ typeId: '../invalid' }, { typeId, password: 'reject' }, { typeId: 3 }]) {
      await expect(registry.execute('platform.data-source.create', payload, context)).resolves.toMatchObject({
        code: 'invalid_payload'
      })
    }
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('returns only safe type metadata and checks permission after loading', async () => {
    const registry = new ViewClientCommandRegistry()
    let allowed = true
    const listTypes = jest.fn(async () => [
      {
        id: '80c3f8c2-1f86-40df-b94c-70263d6d9991',
        name: 'Postgres',
        type: 'postgres',
        configuration: { secret: 'never-exposed' }
      }
    ])
    const unregister = registerDataSourceCreateCommand(registry, {
      canCreate: () => allowed,
      create: async () => undefined,
      listTypes
    })
    await expect(registry.execute('platform.data-source.types', {}, context)).resolves.toEqual({
      success: true,
      items: [{ id: '80c3f8c2-1f86-40df-b94c-70263d6d9991', name: 'Postgres', type: 'postgres' }]
    })
    listTypes.mockImplementationOnce(async () => {
      allowed = false
      return []
    })
    await expect(registry.execute('platform.data-source.types', {}, context)).resolves.toMatchObject({
      code: 'forbidden'
    })
    await expect(registry.execute('platform.data-source.types', {}, context)).resolves.toMatchObject({
      code: 'forbidden'
    })
    expect(listTypes).toHaveBeenCalledTimes(2)
    unregister()
    await expect(registry.execute('platform.data-source.types', {}, context)).resolves.toMatchObject({
      code: 'unsupported'
    })
  })
  it('returns only the created id after the platform dialog saves', async () => {
    const registry = new ViewClientCommandRegistry()
    const create = jest.fn(async () => ({ id: 'source-1', options: { password: 'not-for-the-plugin' } }))
    registerDataSourceCreateCommand(registry, { canCreate: () => true, create })
    await expect(registry.execute('platform.data-source.create', {}, context)).resolves.toEqual({
      success: true,
      status: 'created',
      dataSourceId: 'source-1'
    })
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('keeps cancellation distinct from successful creation', async () => {
    const registry = new ViewClientCommandRegistry()
    registerDataSourceCreateCommand(registry, { canCreate: () => true, create: async () => undefined })
    await expect(registry.execute('platform.data-source.create', {}, context)).resolves.toEqual({
      success: true,
      status: 'cancelled'
    })
  })

  it('does not open the dialog without edit permission', async () => {
    const registry = new ViewClientCommandRegistry()
    const create = jest.fn(async () => ({ id: 'source-1' }))
    registerDataSourceCreateCommand(registry, { canCreate: () => false, create })
    expect(await registry.execute('platform.data-source.create', {}, context)).toMatchObject({
      success: false,
      code: 'forbidden'
    })
    expect(create).not.toHaveBeenCalled()
  })

  it('allows other plugins with edit permission to create a data source', async () => {
    const registry = new ViewClientCommandRegistry()
    const create = jest.fn(async () => ({ id: 'source-2' }))
    registerDataSourceCreateCommand(registry, { canCreate: () => true, create })
    const otherContext = {
      ...context,
      manifest: { ...context.manifest, source: { provider: 'other', plugin: 'other' } }
    }
    await expect(registry.execute('platform.data-source.create', {}, otherContext)).resolves.toEqual({
      success: true,
      status: 'created',
      dataSourceId: 'source-2'
    })
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('unregisters when its host is destroyed', async () => {
    const registry = new ViewClientCommandRegistry()
    const unregister = registerDataSourceCreateCommand(registry, {
      canCreate: () => true,
      create: async () => undefined
    })
    unregister()
    expect(await registry.execute('platform.data-source.create', {}, context)).toMatchObject({
      success: false,
      code: 'unsupported'
    })
  })
})

describe('Platform data source editing command', () => {
  const id = '28c84475-9074-45d2-8f0e-715381086722'
  it('returns a minimal save receipt and keeps cancellation distinct', async () => {
    const registry = new ViewClientCommandRegistry()
    const edit = jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(undefined)
    const unregister = registerDataSourceCreateCommand(registry, {
      canCreate: () => true,
      create: async () => undefined,
      edit
    })
    await expect(registry.execute('platform.data-source.edit', { dataSourceId: id }, context)).resolves.toEqual({
      success: true,
      status: 'updated',
      dataSourceId: id
    })
    expect(edit).toHaveBeenCalledWith(id)
    await expect(registry.execute('platform.data-source.edit', { dataSourceId: id }, context)).resolves.toEqual({
      success: true,
      status: 'cancelled'
    })
    unregister()
    expect(await registry.execute('platform.data-source.edit', { dataSourceId: id }, context)).toMatchObject({
      code: 'unsupported'
    })
  })
  it('checks current permission on each invocation and rejects credential payloads', async () => {
    const registry = new ViewClientCommandRegistry()
    const edit = jest.fn(async () => true)
    let allowed = false
    registerDataSourceCreateCommand(registry, { canCreate: () => allowed, create: async () => undefined, edit })
    expect(await registry.execute('platform.data-source.edit', { dataSourceId: id }, context)).toMatchObject({
      code: 'forbidden'
    })
    allowed = true
    for (const payload of [
      {},
      { dataSourceId: '../source' },
      { dataSourceId: id, options: { password: 'never-accepted' } }
    ]) {
      expect(await registry.execute('platform.data-source.edit', payload, context)).toMatchObject({
        code: 'invalid_payload'
      })
    }
    expect(edit).not.toHaveBeenCalled()
  })
})

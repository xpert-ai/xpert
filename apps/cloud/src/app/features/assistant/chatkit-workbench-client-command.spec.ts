import { of, Subject } from 'rxjs'
import { createResourceCardContent, type XpertExtensionViewManifest } from '@xpert-ai/contracts'
import { createChatkitWorkbenchClientCommandHandler } from './chatkit-workbench-client-command'

const manifest: XpertExtensionViewManifest = {
  key: 'platform.project-tasks__timeline',
  title: { en_US: 'Tasks' },
  hostType: 'agent',
  slot: 'agent.workbench',
  source: { provider: 'platform.project-tasks' },
  view: {
    type: 'remote_component',
    runtime: 'react',
    protocolVersion: 1,
    component: { isolation: 'iframe', entry: 'project-tasks' },
    dataSource: { mode: 'platform' }
  },
  dataSource: { mode: 'platform' },
  clientCommands: [{ key: 'workbench.navigation.open', label: { en_US: 'Open' } }]
}
const request: Parameters<ReturnType<typeof createChatkitWorkbenchClientCommandHandler>>[0] = {
  hostType: 'agent',
  hostId: 'assistant',
  viewKey: manifest.key,
  commandKey: 'workbench.navigation.open',
  payload: { target: 'assistant.conversation', conversationId: 'conversation', executionId: 'execution' }
}
function setup(views: XpertExtensionViewManifest[] = [manifest]) {
  const scope = { assistantId: 'assistant', runtimeScope: { projectId: 'project', conversationId: 'current' } }
  const getSlotViews = jest.fn(() => of(views))
  const execute = jest.fn().mockResolvedValue({ success: true, status: 'opened' })
  return {
    scope,
    getSlotViews,
    execute,
    run: createChatkitWorkbenchClientCommandHandler({
      getScope: () => ({ ...scope, runtimeScope: { ...scope.runtimeScope } }),
      views: { getSlotViews },
      commands: { execute }
    })
  }
}
describe('embedded ChatKit Workbench host bridge', () => {
  it('accepts only a created project ID for navigation from a declared application view', async () => {
    const commandKey = 'workbench.project.create_from_app'
    const projectId = 'fc7454a1-2138-41e6-83b8-21b26a9389a8'
    const openProject = jest.fn().mockResolvedValue(true)
    const execute = jest.fn()
    const run = createChatkitWorkbenchClientCommandHandler({
      getScope: () => ({ assistantId: 'assistant', runtimeScope: {} }),
      views: {
        getSlotViews: () => of([{ ...manifest, clientCommands: [{ key: commandKey, label: { en_US: 'Create' } }] }])
      },
      commands: { execute },
      openProject
    })
    await expect(run({ ...request, commandKey, payload: { projectId, name: 'forged' } })).resolves.toMatchObject({
      success: false
    })
    await expect(run({ ...request, commandKey, payload: { projectId } })).resolves.toEqual({ success: true })
    expect(openProject).toHaveBeenCalledTimes(1)
    expect(openProject).toHaveBeenCalledWith({ projectId, view: { viewKey: manifest.key } })
    expect(execute).not.toHaveBeenCalled()
  })

  it('restricts activity reads to the verified built-in manifest and the original scope', async () => {
    const scope = { assistantId: 'assistant', runtimeScope: { projectId: 'original' } }
    const key = 'platform.activity-center__runs'
    const commandKey = 'activity_center_read'
    const entry = {
      ...manifest,
      key,
      source: { provider: 'platform.activity-center' },
      clientCommands: [{ key: commandKey, label: { en_US: 'Read' } }]
    }
    const readPersonal = jest.fn(async () => {
      scope.runtimeScope.projectId = 'switched'
      return { success: true, data: { item: {} } }
    })
    const run = createChatkitWorkbenchClientCommandHandler({
      getScope: () => ({ ...scope, runtimeScope: { ...scope.runtimeScope } }),
      views: { getSlotViews: () => of([entry, { ...entry, key: 'foreign' }]) },
      commands: { execute: jest.fn() },
      activity: { readPersonal, link: jest.fn() }
    })
    expect(await run({ ...request, commandKey, viewKey: 'foreign' })).toMatchObject({
      success: false,
      code: 'forbidden'
    })
    expect(readPersonal).not.toHaveBeenCalled()
    expect(await run({ ...request, commandKey, viewKey: key })).toEqual({ success: false, code: 'stale_context' })
    expect(readPersonal).toHaveBeenCalledWith('assistant', { projectId: 'original' }, request.payload)
  })
  it('limits activity navigation to the two declared Views and binds the direction to the source', async () => {
    const commandKey = 'activity_center_link'
    const provider = 'execution_observability.analytics'
    const admin = {
      ...manifest,
      key: provider + '__timeline',
      source: { provider, plugin: '@xpert-ai/plugin-execution-observability' },
      clientCommands: [{ key: commandKey, label: { en_US: 'Activity' } }]
    }
    const center = { ...admin, key: 'platform.activity-center__runs', source: { provider: 'platform.activity-center' } }
    const link = jest.fn().mockResolvedValue({ success: true })
    const run = (entry: XpertExtensionViewManifest) =>
      createChatkitWorkbenchClientCommandHandler({
        getScope: () => ({ assistantId: 'assistant', runtimeScope: {} }),
        views: { getSlotViews: () => of([entry]) },
        commands: { execute: jest.fn() },
        activity: { readPersonal: jest.fn(), link }
      })({ ...request, viewKey: entry.key, commandKey, payload: { action: 'available' } })
    expect(await run({ ...admin, source: { provider } })).toMatchObject({ success: false })
    expect(await run({ ...center, source: { ...center.source, plugin: 'foreign' } })).toMatchObject({ success: false })
    expect(link).not.toHaveBeenCalled()
    await run(admin)
    await run(center)
    expect(link.mock.calls.map((call) => call[0])).toEqual(['analytics', 'activity'])
  })
  it('binds an in-place link to the visible destination in the authorized slot', async () => {
    const commandKey = 'activity_center_link'
    const center = {
      ...manifest,
      key: 'platform.activity-center__runs',
      source: { provider: 'platform.activity-center' },
      clientCommands: [{ key: commandKey, label: { en_US: 'Analyze' } }]
    }
    const destination = {
      ...manifest,
      key: 'execution_observability.analytics__timeline',
      source: { provider: 'execution_observability.analytics', plugin: '@xpert-ai/plugin-execution-observability' }
    }
    const openView = jest.fn().mockResolvedValue(true)
    const getSlotViews = jest.fn(() => of([center, destination]))
    const run = createChatkitWorkbenchClientCommandHandler({
      getScope: () => ({ assistantId: 'assistant', assistantSlug: 'host-slug', runtimeScope: {} }),
      views: { getSlotViews },
      commands: { execute: jest.fn() },
      openView,
      activity: {
        readPersonal: jest.fn(),
        link: async (_from, _host, _scope, _payload, _current, workbench) => {
          expect(workbench?.slug).toBe('host-slug')
          expect(await workbench?.openView({ viewKey: manifest.key })).toBe(false)
          return { success: await workbench.openView({ viewKey: destination.key }) }
        }
      }
    })
    const click = () => run({ ...request, viewKey: center.key, commandKey, payload: { action: 'open' } })
    expect(await click()).toEqual({ success: true })
    expect(openView).toHaveBeenCalledWith(
      { viewKey: destination.key },
      { assistantId: 'assistant', manifests: [destination] }
    )
    getSlotViews.mockReturnValueOnce(of([center, { ...destination, visible: false }]))
    expect(await click()).toEqual({ success: false })
    getSlotViews.mockReturnValueOnce(
      of([center, { ...destination, source: { ...destination.source, plugin: 'another' } }])
    )
    expect(await click()).toEqual({ success: false })
    expect(openView).toHaveBeenCalledTimes(1)
  })
  it('uses current server declarations and dispatches the exact execution to existing host commands', async () => {
    const { run, getSlotViews, execute } = setup()
    expect(await run(request)).toEqual({ success: true, status: 'opened' })
    expect(getSlotViews).toHaveBeenCalledWith('agent', 'assistant', 'agent.workbench', {
      runtimeScope: { projectId: 'project', conversationId: 'current' }
    })
    expect(execute).toHaveBeenCalledWith(request.commandKey, request.payload, {
      hostType: 'agent',
      hostId: 'assistant',
      viewKey: manifest.key,
      manifest,
      runtimeScope: { projectId: 'project', conversationId: 'current' }
    })
  })
  it.each([
    { views: [] },
    { views: [{ ...manifest, visible: false }] },
    { views: [{ ...manifest, clientCommands: [] }] }
  ])('rejects missing, hidden or undeclared view commands', async ({ views }) => {
    const { run, execute } = setup(views)
    expect(await run(request)).toEqual({ success: false, code: 'forbidden' })
    expect(execute).not.toHaveBeenCalled()
  })
  it('rejects requests from a previous Assistant runtime', async () => {
    const { run, getSlotViews, execute } = setup()
    expect(await run({ ...request, hostId: 'old-assistant' })).toEqual({ success: false, code: 'stale_context' })
    expect(getSlotViews).not.toHaveBeenCalled()
    expect(execute).not.toHaveBeenCalled()
  })
  it('does not navigate if the project changed while loading declarations', async () => {
    const { run, scope, getSlotViews, execute } = setup()
    const pending = new Subject<XpertExtensionViewManifest[]>()
    getSlotViews.mockReturnValue(pending)
    const result = run(request)
    scope.runtimeScope.projectId = 'other-project'
    pending.next([manifest])
    expect(await result).toEqual({ success: false, code: 'stale_context' })
    expect(execute).not.toHaveBeenCalled()
    expect(pending.observed).toBe(false)
  })
})

const receipt = createResourceCardContent({
  resource: { namespace: 'platform', type: 'project', id: 'project' },
  title: 'Bid project',
  open: { target: 'assistant.project', projectId: 'project', viewKey: manifest.key }
})
const cardRequest = { ...request, resourceCard: { messageId: 'reply', id: receipt.id } }
describe('persisted Resource Card navigation', () => {
  function cards(allowed = true, projectId: string | null = 'project') {
    const execute = jest.fn().mockResolvedValue({ success: true })
    const getSlotViews = jest.fn(() => of([{ ...manifest, clientCommands: [] }]))
    const handler = createChatkitWorkbenchClientCommandHandler({
      getScope: () => ({ assistantId: 'assistant', runtimeScope: { conversationId: 'current', projectId } }),
      views: { getSlotViews },
      commands: { execute },
      conversations: {
        getMessages: jest.fn(() =>
          of({ total: 1, items: allowed ? [{ id: 'reply', role: 'ai', content: [receipt] }] : [] })
        )
      }
    })
    return { execute, handler, getSlotViews }
  }
  it('ignores a forged payload and navigates to the persisted platform Project', async () => {
    const { handler, execute } = cards()
    expect(
      await handler({
        ...cardRequest,
        payload: { target: 'assistant.project', projectId: 'forged' }
      })
    ).toEqual({ success: true })
    expect(execute).toHaveBeenCalledWith(
      request.commandKey,
      receipt.data.open,
      expect.objectContaining({ viewKey: manifest.key })
    )
  })
  it.each([null, 'another-project'])(
    'resolves the receipt Project independently of the mounted chat scope (%s)',
    async (projectId) => {
      const { handler, getSlotViews } = cards(true, projectId)
      expect(await handler(cardRequest)).toEqual({ success: true })
      expect(getSlotViews).toHaveBeenCalledWith('agent', 'assistant', 'agent.workbench', {
        runtimeScope: { projectId: 'project' }
      })
    }
  )

  it('identifies an unavailable view only after verifying the persisted card', async () => {
    const { handler, execute, getSlotViews } = cards()
    getSlotViews.mockReturnValueOnce(of([]))
    expect(await handler(cardRequest)).toEqual({ success: false, code: 'view_unavailable' })
    expect(execute).not.toHaveBeenCalled()
  })

  it('rejects missing or inaccessible historical receipts', async () => {
    const { handler, execute } = cards(false)
    expect(await handler(cardRequest)).toEqual({
      success: false,
      code: 'forbidden'
    })
    expect(execute).not.toHaveBeenCalled()
  })
})

describe('built-in Assistant settings host commands', () => {
  const key = 'platform.assistant-settings__settings'
  const commandKey = 'assistant_settings_published'
  function settingsBridge(provider = 'platform.assistant-settings') {
    const settings = { published: jest.fn(), open: jest.fn(), close: jest.fn().mockResolvedValue(true) }
    const run = createChatkitWorkbenchClientCommandHandler({
      getScope: () => ({ assistantId: 'assistant', runtimeScope: {} }),
      views: {
        getSlotViews: () =>
          of([
            {
              ...manifest,
              key,
              source: { provider },
              clientCommands: [
                { key: commandKey },
                { key: 'assistant_settings_open' },
                { key: 'assistant_settings_close' }
              ]
            }
          ])
      },
      commands: { execute: jest.fn() },
      settings
    })
    return { run, settings }
  }
  it('refreshes only the current assistant and ignores a payload override', async () => {
    const { run, settings } = settingsBridge()
    await run({ ...request, viewKey: key, commandKey, payload: { assistantId: 'other' } })
    expect(settings.published).toHaveBeenCalledWith('assistant')
  })
  it('rejects other providers and arbitrary navigation', async () => {
    const other = settingsBridge('plugin')
    await other.run({ ...request, viewKey: key, commandKey })
    expect(other.settings.published).not.toHaveBeenCalled()
    const { run, settings } = settingsBridge()
    await run({
      ...request,
      viewKey: key,
      commandKey: 'assistant_settings_open',
      payload: { target: 'orchestration', id: '../other' }
    })
    expect(
      await run({
        ...request,
        viewKey: key,
        commandKey: 'assistant_settings_open',
        payload: { target: 'studio', id: 'expert' }
      })
    ).toEqual({ success: false, code: 'invalid' })
    expect(settings.open).not.toHaveBeenCalled()
    await run({
      ...request,
      viewKey: key,
      commandKey: 'assistant_settings_open',
      payload: { target: 'orchestration', id: 'expert' }
    })
    expect(settings.open).toHaveBeenCalledWith(['/chat/assistant-settings', 'expert'])
  })
  it('closes the current settings view through the trusted host', async () => {
    const { run, settings } = settingsBridge()
    await expect(
      run({ ...request, viewKey: key, commandKey: 'assistant_settings_close', payload: {} })
    ).resolves.toEqual({ success: true })
    expect(settings.close).toHaveBeenCalledTimes(1)
  })
})

it('never executes a server action through the resource navigation bridge', async () => {
  const { run, execute, getSlotViews } = setup()
  expect(await run({ ...cardRequest, commandKey: 'resource-card.confirm' })).toMatchObject({
    success: false,
    code: 'forbidden'
  })
  expect(execute).not.toHaveBeenCalled()
  expect(getSlotViews).not.toHaveBeenCalled()
})

describe('signed-in workbench actions', () => {
  const viewKey = 'platform.assistant-settings__settings'
  const entry = {
    ...manifest,
    key: viewKey,
    source: { provider: 'platform.assistant-settings' },
    actions: [{ key: 'hostAction', label: { en_US: 'Host' }, actionType: 'invoke' as const }],
    clientCommands: [{ key: 'workbench.host.action' }]
  }
  const message = {
    ...request,
    viewKey,
    commandKey: 'workbench.host.action',
    payload: { input: { operation: 'example' } }
  }
  function setupHost(view: XpertExtensionViewManifest = entry) {
    const hostAction = jest.fn().mockResolvedValue({ saved: true })
    const scope = {
      assistantId: request.hostId,
      organizationId: 'org',
      runtimeScope: { projectId: 'project', groupId: undefined as string | undefined }
    }
    const run = createChatkitWorkbenchClientCommandHandler({
      getScope: () => ({ ...scope, runtimeScope: { ...scope.runtimeScope } }),
      views: { getSlotViews: () => of([view]) },
      commands: { execute: jest.fn() },
      settings: { hostAction, open: jest.fn(), published: jest.fn() }
    })
    return { run, scope, hostAction }
  }
  it('checks the scope before host side effects and discards a stale response', async () => {
    const { run, scope, hostAction } = setupHost()
    expect(await run(message)).toEqual({ saved: true })
    expect(hostAction).toHaveBeenCalledWith(
      request.hostId,
      viewKey,
      scope.runtimeScope,
      message.payload,
      expect.any(Function)
    )
    hostAction.mockImplementationOnce(async (_id, _view, _scope, _payload, active) => {
      scope.organizationId = 'other'
      expect(active()).toBe(false)
      return { saved: true }
    })
    expect(await run(message)).toMatchObject({ code: 'stale_context' })
  })
  it('rejects substituted sources, unadvertised commands, groups and foreign assistants', async () => {
    for (const view of [
      { ...entry, source: { ...entry.source, plugin: 'third-party' } },
      { ...entry, actions: [] },
      { ...entry, clientCommands: [] }
    ]) {
      const { run, hostAction } = setupHost(view)
      expect(await run(message)).toMatchObject({ success: false })
      expect(hostAction).not.toHaveBeenCalled()
    }
    const { run, scope, hostAction } = setupHost()
    expect(await run({ ...message, hostId: 'other' })).toMatchObject({ success: false })
    scope.runtimeScope.groupId = 'group'
    expect(await run(message)).toMatchObject({ success: false })
    expect(hostAction).not.toHaveBeenCalled()
  })
})

import { Dialog } from '@angular/cdk/dialog'
import { TestBed } from '@angular/core/testing'
import { of } from 'rxjs'
import { Store } from '../../@core/state/store.service'
import {
  ViewClientCommandContext,
  ViewClientCommandRegistry
} from '../../@shared/view-extension/view-client-command-registry.service'
import { provideEventSubscriptionCommand } from './event-subscription-command'

jest.mock('../../@shared/view-extension/subscription-dialog.component', () => ({ SubscriptionDialog: class {} }))
jest.mock('../../@core/state/store.service', () => ({ Store: class {} }))

const command = 'event-subscription.open'
const payload = { adapter: 'task', sourceBindingRef: 'source', group: true, label: 'Alerts' }
const context: ViewClientCommandContext = {
  hostType: 'agent',
  hostId: 'lead',
  viewKey: 'view',
  manifest: {
    key: 'view',
    title: 'Events',
    hostType: 'agent',
    slot: 'agent.workbench',
    source: { provider: 'test', plugin: 'tasks' },
    view: { type: 'table' },
    dataSource: { mode: 'platform' },
    clientCommands: [{ key: command, required: true }]
  },
  runtimeScope: { projectId: 'project', groupId: 'team' }
}

function setup() {
  const open = jest.fn().mockReturnValue({ closed: of(true) })
  const store = { user: { id: 'owner' }, organizationId: 'org' }
  TestBed.configureTestingModule({
    teardown: { destroyAfterEach: true },
    providers: [
      { provide: Dialog, useValue: { open } },
      { provide: Store, useValue: store },
      provideEventSubscriptionCommand()
    ]
  })
  const registry = TestBed.inject(ViewClientCommandRegistry)
  return {
    store,
    open,
    registry,
    execute: (body: unknown = payload, ctx = context) => registry.execute(command, body, ctx)
  }
}

describe('Event subscription command', () => {
  it('derives scope from the active host and unregisters with the environment', async () => {
    const { open, execute, registry } = setup()
    expect(registry.supportsView(context.manifest)).toBe(true)
    expect(await execute()).toEqual({ success: true })
    expect(open.mock.calls[0][1].data.target).toEqual({
      ...payload,
      plugin: 'tasks',
      assistant: 'lead',
      project: 'project',
      groupId: 'team'
    })
    TestBed.resetTestingModule()
    expect(registry.supportsView(context.manifest)).toBe(false)
  })

  it('rejects injected identity, invalid payloads and commands not authorized on this view', async () => {
    const { execute, open, store } = setup()
    for (const extra of [
      { assistant: 'other' },
      { plugin: 'other' },
      { groupId: 'other' },
      { project: 'other' },
      { group: 'yes' },
      { label: '  ' },
      { sourceBindingRef: '' }
    ]) {
      expect(await execute({ ...payload, ...extra })).toEqual({ success: false, code: 'forbidden' })
    }
    for (const ctx of [
      { ...context, viewKey: 'other' },
      { ...context, hostType: 'project' },
      { ...context, manifest: { ...context.manifest, visible: false } },
      { ...context, manifest: { ...context.manifest, source: { provider: 'test' } } },
      { ...context, manifest: { ...context.manifest, clientCommands: [] } }
    ])
      expect(await execute(payload, ctx)).toMatchObject({ success: false })
    store.organizationId = ''
    expect(await execute()).toMatchObject({ success: false })
    expect(open).not.toHaveBeenCalled()
  })

  it('rejects dismissal, negative acknowledgment and a result from another session', async () => {
    const { open, execute, store } = setup()
    open.mockReturnValueOnce({ closed: of(undefined) }).mockReturnValueOnce({ closed: of(false) })
    expect(await execute()).toEqual({ success: false })
    expect(await execute()).toEqual({ success: false })
    open.mockImplementationOnce(() => {
      store.user.id = 'other'
      return { closed: of(true) }
    })
    expect(await execute()).toEqual({ success: false })
    expect(open.mock.calls[2][1].data.isCurrent()).toBe(false)
  })
})

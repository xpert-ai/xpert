import { TestBed } from '@angular/core/testing'
import type { ConnectorBinding, ConnectorStrategyDefinition } from '@xpert-ai/plugin-sdk/connector'
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'
import { of, Subject } from 'rxjs'
import { ToastrService, XpertConnectorService } from '../../@core'
import { XpertProjectConnectorsDialogComponent } from './project-connectors-dialog.component'

const sharedDefinition = {
  provider: 'shared-provider',
  label: { en_US: 'Shared provider' },
  auth: { type: 'oauth2' },
  authorizationModes: ['shared', 'personal']
} satisfies ConnectorStrategyDefinition

const legacyDefinition = {
  provider: 'legacy-provider',
  label: { en_US: 'Legacy provider' },
  auth: { type: 'oauth2' }
} satisfies ConnectorStrategyDefinition

const mailDefinition = {
  provider: 'mail',
  label: { en_US: 'Mail' },
  authMethods: [
    {
      id: 'imap_smtp',
      type: 'api_key',
      label: 'IMAP/SMTP',
      credentials: {
        fields: [
          { name: 'imapHost', label: 'IMAP Host', type: 'text', required: true },
          { name: 'imapPass', label: 'IMAP Password', type: 'password', secret: true, required: true }
        ],
        defaultValues: { imapHost: 'imap.acme.com', imapPass: 'never-prefill' }
      }
    }
  ]
} satisfies ConnectorStrategyDefinition

const personalBinding = {
  id: 'personal-binding',
  provider: 'shared-provider',
  status: 'active',
  scopeType: 'project',
  scope: { type: 'project', projectId: 'project-1' },
  authorizationMode: 'personal'
} satisfies ConnectorBinding

const sharedBinding = {
  ...personalBinding,
  id: 'shared-binding',
  authorizationMode: 'shared'
} satisfies ConnectorBinding

const mailBinding = {
  id: 'mail-binding',
  provider: 'mail',
  authMethodId: 'imap_smtp',
  status: 'active',
  scopeType: 'project',
  scope: { type: 'project', projectId: 'project-1' },
  authorizationMode: 'shared',
  profile: { email: 'project-hr@acme.com' }
} satisfies ConnectorBinding

describe('XpertProjectConnectorsDialogComponent', () => {
  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    TestBed.resetTestingModule()
  })

  it.each(['delete', 'close', 'destroy', 'switch'] as const)('stops a pending authorization on %s', async (action) => {
    const { component, connectorService, fixture } = await createComponent({
      canManage: true,
      definitions: [sharedDefinition, mailDefinition],
      bindings: [sharedBinding]
    })
    jest.useFakeTimers()
    jest.spyOn(window, 'open').mockReturnValue(null)
    const pending = {
      status: 'pending',
      connector: { ...sharedBinding, status: 'pending' },
      authorizationUrl: '/authorize'
    }
    connectorService.connectBinding.mockReturnValue(of(pending))
    const poll = new Subject<typeof pending>()
    connectorService.bindingAuthorizationStatus.mockReturnValue(poll)
    const form = component.formFor(sharedBinding, sharedDefinition)
    await component.connect(sharedBinding, sharedDefinition)
    expect(component.pendingAuthorizationUrls()[sharedBinding.id]).toBe('/authorize')
    await jest.advanceTimersByTimeAsync(5000)
    expect(connectorService.bindingAuthorizationStatus).toHaveBeenCalledTimes(1)
    if (action === 'delete') await component.deleteBinding(sharedBinding)
    if (action === 'close') component.close()
    if (action === 'destroy') fixture.destroy()
    if (action === 'switch') component.selectProvider(sharedDefinition.provider)
    poll.next({ ...pending, authorizationUrl: '/late' })
    await jest.advanceTimersByTimeAsync(15000)
    expect(connectorService.bindingAuthorizationStatus).toHaveBeenCalledTimes(1)
    expect(component.pendingAuthorizationUrls()).toEqual({})
    if (action === 'delete') {
      expect(component.bindings()).toEqual([])
      expect(component.formFor(sharedBinding, sharedDefinition)).not.toBe(form)
    }
  })

  it('makes no status request after deleting a pending binding before its timer fires', async () => {
    const { component, connectorService } = await createComponent({
      canManage: true,
      definitions: [sharedDefinition],
      bindings: [sharedBinding]
    })
    jest.useFakeTimers()
    jest.spyOn(window, 'open').mockReturnValue(null)
    connectorService.connectBinding.mockReturnValue(of({ authorizationUrl: '/authorize', connector: sharedBinding }))
    await component.connect(sharedBinding, sharedDefinition)
    await component.deleteBinding(sharedBinding)
    await jest.advanceTimersByTimeAsync(15000)
    expect(connectorService.bindingAuthorizationStatus).not.toHaveBeenCalled()
  })

  it('loads definitions and bindings from the selected Project scope', async () => {
    const { component, connectorService } = await createComponent({
      canManage: true,
      definitions: [sharedDefinition],
      bindings: [sharedBinding]
    })

    expect(connectorService.scopedDefinitions).toHaveBeenCalledWith('project', 'project-1')
    expect(connectorService.listBindings).toHaveBeenCalledWith('project', 'project-1')
    expect(component.definitions()).toEqual([sharedDefinition])
    expect(component.bindings()).toEqual([sharedBinding])
    expect(component.availableDefinitions()).toEqual([])
  })

  it.each([legacyDefinition, sharedDefinition])(
    'only creates shared Project bindings for $provider',
    async (definition) => {
      const { component, connectorService } = await createComponent({
        canManage: true,
        definitions: [definition],
        bindings: []
      })

      component.selectProvider(definition.provider)
      await component.createBinding()

      expect(connectorService.createBinding).toHaveBeenCalledWith({
        scope: { type: 'project', projectId: 'project-1' },
        provider: definition.provider,
        authorizationMode: 'shared'
      })
    }
  )

  it('does not let a manager connect a legacy personal binding', async () => {
    const { component, connectorService } = await createComponent({
      canManage: true,
      definitions: [sharedDefinition],
      bindings: [personalBinding]
    })

    expect(component.canConnect(personalBinding)).toBe(false)
    await component.connect(personalBinding, sharedDefinition)
    expect(connectorService.connectBinding).not.toHaveBeenCalled()
  })

  it('prevents non-managers from creating, removing or connecting even a legacy personal binding', async () => {
    const { component, connectorService } = await createComponent({
      canManage: false,
      definitions: [sharedDefinition],
      bindings: [sharedBinding, personalBinding]
    })

    component.selectProvider(sharedDefinition.provider)
    await component.createBinding()
    await component.deleteBinding(sharedBinding)

    expect(connectorService.createBinding).not.toHaveBeenCalled()
    expect(connectorService.deleteBinding).not.toHaveBeenCalled()
    expect(component.canConnect(sharedBinding)).toBe(false)
    expect(component.canConnect(personalBinding)).toBe(false)
    await component.connect(sharedBinding, sharedDefinition)
    await component.connect(personalBinding, sharedDefinition)
    expect(connectorService.connectBinding).not.toHaveBeenCalled()
  })

  it('never prefills secret fields and omits blank secret values when rotating an active api_key connector', async () => {
    const { component, connectorService } = await createComponent({
      canManage: true,
      definitions: [mailDefinition],
      bindings: [mailBinding]
    })

    expect(component.accountSummary(mailBinding)).toBe('project-hr@acme.com')
    const form = component.formFor(mailBinding, mailDefinition)
    expect(form.controls['imapHost'].value).toBe('imap.acme.com')
    expect(form.controls['imapPass'].value).toBe('')
    expect(form.valid).toBe(true)

    await component.connect(mailBinding, mailDefinition)

    expect(connectorService.connectBinding).toHaveBeenCalledWith('mail-binding', {
      authMethodId: 'imap_smtp',
      values: { imapHost: 'imap.acme.com' }
    })
  })
})

async function createComponent(input: {
  canManage: boolean
  definitions: ConnectorStrategyDefinition[]
  bindings: ConnectorBinding[]
}) {
  const connectorService = {
    scopedDefinitions: jest.fn(() => of(input.definitions)),
    listBindings: jest.fn(() => of(input.bindings)),
    createBinding: jest.fn(() => of(sharedBinding)),
    deleteBinding: jest.fn(() => of(undefined)),
    connectBinding: jest.fn().mockReturnValue(of({ status: 'active', connector: mailBinding })),
    bindingAuthorizationStatus: jest.fn()
  }

  await TestBed.configureTestingModule({
    imports: [XpertProjectConnectorsDialogComponent],
    providers: [
      { provide: XpertConnectorService, useValue: connectorService },
      { provide: ToastrService, useValue: { error: jest.fn() } },
      { provide: DialogRef, useValue: { close: jest.fn() } },
      { provide: DIALOG_DATA, useValue: { projectId: 'project-1', canManage: input.canManage } }
    ]
  })
    .overrideComponent(XpertProjectConnectorsDialogComponent, { set: { template: '', imports: [] } })
    .compileComponents()

  const fixture = TestBed.createComponent(XpertProjectConnectorsDialogComponent)
  await fixture.whenStable()

  return { component: fixture.componentInstance, connectorService, fixture }
}

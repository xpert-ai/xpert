import { TestBed } from '@angular/core/testing'
import { TranslateService } from '@ngx-translate/core'
import type { PluginApplicationConnectorRequirement } from '@xpert-ai/contracts'
import type { ConnectorStrategyDefinition } from '@xpert-ai/plugin-sdk/connector'
import { of, Subject } from 'rxjs'
import { PluginApplicationService, ToastrService, XpertConnectorService } from '@cloud/app/@core'
import { ApplicationConnectorsComponent } from './app-connectors.component'

const mailDefinition: ConnectorStrategyDefinition = {
  provider: 'mail',
  label: { en_US: 'Mail', zh_Hans: '邮箱' },
  authMethods: [
    {
      id: 'imap_smtp',
      type: 'api_key',
      label: 'IMAP / SMTP',
      credentials: {
        fields: [
          { name: 'imapHost', label: 'IMAP Host', type: 'text', required: true },
          { name: 'imapPass', label: 'IMAP Password', type: 'password', secret: true, required: true }
        ],
        defaultValues: { imapHost: 'imap.acme.com', imapPass: 'should-never-prefill' }
      }
    }
  ]
}

describe('ApplicationConnectorsComponent', () => {
  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    TestBed.resetTestingModule()
  })

  async function setup(requirements: PluginApplicationConnectorRequirement[], canManage = true) {
    const applications = {
      prepare: jest.fn(() => of({ appId: 'app', status: 'configuring', workspaceId: 'ws-prepared' })),
      bindConnector: jest.fn(() => of({ appId: 'app', status: 'configuring', workspaceId: 'ws-prepared' }))
    }
    const connectors = {
      definitions: jest.fn(() => of([mailDefinition])),
      connect: jest.fn().mockReturnValue(
        of({
          status: 'active',
          connector: { id: 'binding-mail-1', provider: 'mail', status: 'active' }
        })
      ),
      disconnect: jest.fn(() => of(undefined)),
      pollAuthorization: jest.fn()
    }

    await TestBed.configureTestingModule({
      imports: [ApplicationConnectorsComponent],
      providers: [
        { provide: PluginApplicationService, useValue: applications },
        { provide: XpertConnectorService, useValue: connectors },
        { provide: ToastrService, useValue: { error: jest.fn(), success: jest.fn() } },
        { provide: TranslateService, useValue: { instant: (key: string) => key } }
      ]
    })
      .overrideComponent(ApplicationConnectorsComponent, { set: { template: '', imports: [] } })
      .compileComponents()

    const fixture = TestBed.createComponent(ApplicationConnectorsComponent)
    fixture.componentRef.setInput('application', { pluginName: '@acme/hiring', appName: 'talent-scout' })
    fixture.componentRef.setInput('requirements', requirements)
    fixture.componentRef.setInput('canManage', canManage)
    fixture.detectChanges()
    return { component: fixture.componentInstance, applications, connectors, fixture }
  }

  const existing: PluginApplicationConnectorRequirement = {
    key: 'mail',
    provider: 'mail',
    label: 'Mail',
    optional: true,
    providerAvailable: true,
    status: 'active',
    workspaceId: 'ws',
    bindingId: 'binding-mail-1'
  }

  it.each(['cancel', 'disconnect', 'destroy', 'change scope', 'switch'] as const)(
    'discards stale polling results on %s',
    async (action) => {
      const other = { ...existing, key: 'other', bindingId: 'second' }
      const { component, connectors, fixture } = await setup([existing, other])
      jest.useFakeTimers()
      const pending = { connector: { id: existing.bindingId, status: 'pending' }, authorizationUrl: '/authorize' }
      connectors.connect.mockReturnValue(of(pending))
      const poll = new Subject<typeof pending>()
      connectors.pollAuthorization.mockReturnValue(poll)
      await component.openEditor(existing)
      const oldForm = component.activeForm()
      await component.submit(existing)
      expect(component.pendingAuthorizationUrl()).toBe('/authorize')
      await jest.advanceTimersByTimeAsync(5000)
      expect(connectors.pollAuthorization).toHaveBeenCalledTimes(1)
      if (action === 'cancel') component.cancelEditor()
      if (action === 'disconnect') await component.disconnect(existing)
      if (action === 'destroy') fixture.destroy()
      if (action === 'change scope') {
        fixture.componentRef.setInput('workspaceId', 'replacement')
        fixture.detectChanges()
      }
      if (action === 'switch') await component.openEditor(other)
      poll.next({ ...pending, authorizationUrl: '/late' })
      await jest.advanceTimersByTimeAsync(15000)
      expect(connectors.pollAuthorization).toHaveBeenCalledTimes(1)
      expect(component.activeForm()).not.toBe(oldForm)
      expect(component.pendingAuthorizationUrl()).toBeNull()
      expect(component.editingKey()).toBe(action === 'switch' ? 'other' : null)
    }
  )

  it('does not bind or schedule a late connection after cancellation', async () => {
    const { component, connectors, applications } = await setup([existing])
    const result = new Subject<{ connector: { id: string }; authorizationUrl: string }>()
    connectors.connect.mockReturnValue(result)
    await component.openEditor(existing)
    const submitted = component.submit(existing)
    component.cancelEditor()
    result.next({ connector: { id: 'late' }, authorizationUrl: '/late' })
    await submitted
    expect(applications.bindConnector).not.toHaveBeenCalled()
    expect(component.pendingAuthorizationUrl()).toBeNull()
    expect(component.configuring()).toBe(false)
  })

  it('prepares the application workspace, leaves secret fields blank, and binds the connected shared connector', async () => {
    const requirement: PluginApplicationConnectorRequirement = {
      key: 'recruiting_mail',
      provider: 'mail',
      label: 'Recruiting Email',
      optional: true,
      providerAvailable: true,
      status: 'not_configured',
      bindingId: null,
      workspaceId: null,
      profile: null
    }
    const { component, applications, connectors } = await setup([requirement])
    const refreshed = jest.fn()
    component.refresh.subscribe(refreshed)

    await component.openEditor(requirement)

    expect(applications.prepare).toHaveBeenCalledWith({ pluginName: '@acme/hiring', appName: 'talent-scout' })
    expect(connectors.definitions).toHaveBeenCalledWith('ws-prepared')
    const form = component.activeForm()
    if (!form) throw new Error('Expected the connector editor to be open')
    expect(form.controls['imapHost'].value).toBe('imap.acme.com')
    expect(form.controls['imapPass'].value).toBe('')

    form.controls['imapPass'].setValue('real-app-password')
    await component.submit(requirement)

    expect(connectors.connect).toHaveBeenCalledWith('ws-prepared', 'mail', {
      authMethodId: 'imap_smtp',
      values: { imapHost: 'imap.acme.com', imapPass: 'real-app-password' }
    })
    expect(applications.bindConnector).toHaveBeenCalledWith({
      pluginName: '@acme/hiring',
      appName: 'talent-scout',
      key: 'recruiting_mail',
      bindingId: 'binding-mail-1'
    })
    expect(refreshed).toHaveBeenCalledTimes(1)
  })

  it('allows updating an active api_key connector with a blank secret field and never prefills masked placeholders', async () => {
    const requirement: PluginApplicationConnectorRequirement = {
      key: 'recruiting_mail',
      provider: 'mail',
      label: 'Recruiting Email',
      optional: true,
      providerAvailable: true,
      status: 'active',
      bindingId: 'binding-mail-1',
      workspaceId: 'ws-ready',
      profile: { email: 'hr@acme.com' }
    }
    const { component, applications, connectors } = await setup([requirement])

    expect(component.accountSummary(requirement)).toBe('hr@acme.com')
    await component.openEditor(requirement)

    expect(applications.prepare).not.toHaveBeenCalled()
    const form = component.activeForm()
    if (!form) throw new Error('Expected the connector editor to be open')
    expect(form.controls['imapPass'].value).toBe('')
    expect(form.valid).toBe(true)

    await component.submit(requirement)

    expect(connectors.connect).toHaveBeenCalledWith('ws-ready', 'mail', {
      authMethodId: 'imap_smtp',
      values: { imapHost: 'imap.acme.com' }
    })
  })

  it('disconnects an active connector in the application workspace', async () => {
    const requirement: PluginApplicationConnectorRequirement = {
      key: 'recruiting_mail',
      provider: 'mail',
      label: 'Recruiting Email',
      optional: true,
      providerAvailable: true,
      status: 'active',
      bindingId: 'binding-mail-1',
      workspaceId: 'ws-ready',
      profile: { email: 'hr@acme.com' }
    }
    const { component, connectors } = await setup([requirement])
    const refreshed = jest.fn()
    component.refresh.subscribe(refreshed)

    await component.disconnect(requirement)

    expect(connectors.disconnect).toHaveBeenCalledWith('ws-ready', 'binding-mail-1')
    expect(refreshed).toHaveBeenCalledTimes(1)
  })
})

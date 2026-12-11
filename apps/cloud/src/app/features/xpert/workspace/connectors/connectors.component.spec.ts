import { Clipboard } from '@angular/cdk/clipboard'
import { DialogRef } from '@angular/cdk/dialog'
import { Component, signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import type {
  ConnectorBinding,
  ConnectorConnectResponse,
  ConnectorOAuthStatusResponse,
  ConnectorStrategyDefinition
} from '@xpert-ai/plugin-sdk/connector'
import { TranslateModule } from '@ngx-translate/core'
import { of, throwError } from 'rxjs'
import { ToastrService, XpertConnectorService, XpertWorkspaceService } from 'apps/cloud/src/app/@core'
import { XpertWorkspaceHomeComponent } from '../home/home.component'
import { BosiConnectorsComponent, XpertConnectorsComponent } from './connectors.component'
import { WORKSPACE_CONNECTOR_DIALOG } from './workspace-connector-dialog'
import { navigateConnectorAuthorization } from './connector-authorization-navigation'
import {
  connectorDefinition,
  legacyDefinition,
  githubDefinition,
  embeddedDefinition,
  workspaceBinding,
  sharedBinding,
  githubBinding,
  embeddedBinding,
  createAuthorizationPopup,
  integrationDefinition
} from './connectors.component.test-fixture'

jest.mock('./connector-authorization-navigation', () => ({ navigateConnectorAuthorization: jest.fn() }))

jest.mock('apps/cloud/src/app/@core', () => {
  const { inject } = require('@angular/core')

  class ToastrService {}
  class XpertConnectorService {}
  class XpertWorkspaceService {}

  return {
    ToastrService,
    XpertConnectorService,
    XpertWorkspaceService,
    getErrorMessage: (error: unknown) => (error instanceof Error ? error.message : String(error)),
    injectToastr: () => inject(ToastrService)
  }
})

jest.mock('../home/home.component', () => ({
  XpertWorkspaceHomeComponent: class XpertWorkspaceHomeComponent {}
}))

@Component({
  selector: 'xpert-connectors',
  standalone: true,
  template: ''
})
class StubXpertConnectorsComponent {}

async function setup(options?: {
  desktopLink?: Record<string, string>
  canManage?: boolean
  definitions?: ConnectorStrategyDefinition[]
  bindings?: ConnectorBinding[]
  connectResponse?: ConnectorConnectResponse
  pollResponse?: ConnectorOAuthStatusResponse
  targetBindingId?: string
  requiredAuthMethodId?: string
  requiredIntegrationId?: string
  authorizationNavigation?: 'current-tab'
}) {
  const workspace = signal({ id: 'workspace-1', organizationId: 'org-1' })
  const connectorSearchQuery = signal('')
  const closeDialog = jest.fn()
  const connectorService = {
    integrationOptions: jest.fn(() =>
      of([{ id: 'saved-app', name: 'Saved GitHub application', organizationId: null }])
    ),
    prepareIntegration: jest.fn(() => of({ id: 'saved-app', name: 'Saved GitHub application', organizationId: null })),
    createBinding: jest.fn(() => of({ ...workspaceBinding, provider: 'github' })),
    scopedDefinitions: jest.fn(() => of(options?.definitions ?? [connectorDefinition])),
    listBindings: jest.fn(() => of(options?.bindings ?? [])),
    connect: jest.fn(() =>
      of(
        options?.connectResponse ?? {
          status: 'active',
          connector: { ...workspaceBinding, status: 'active', profile: { name: 'Connected Account' } }
        }
      )
    ),
    disconnect: jest.fn(() => of(null)),
    connectBinding: jest.fn(() =>
      of(
        options?.connectResponse ?? {
          status: 'active',
          connector: { ...workspaceBinding, status: 'active', profile: { name: 'Connected Account' } }
        }
      )
    ),
    bindingAuthorizationStatus: jest.fn(() =>
      of(
        options?.pollResponse ?? {
          connector: { ...workspaceBinding, status: 'active' },
          granted: true
        }
      )
    ),
    cancelBindingAuthorization: jest.fn(() => of(null))
  }
  const toastr = {
    success: jest.fn(),
    error: jest.fn()
  }
  const clipboard = {
    copy: jest.fn(() => true)
  }

  if (typeof URL.createObjectURL !== 'function') {
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: jest.fn(() => 'blob:qrcode')
    })
  }

  TestBed.resetTestingModule()
  await TestBed.configureTestingModule({
    imports: [TranslateModule.forRoot(), XpertConnectorsComponent],
    providers: [
      ...(options?.targetBindingId
        ? [
            {
              provide: WORKSPACE_CONNECTOR_DIALOG,
              useValue: {
                workspaceId: 'workspace-1',
                bindingId: options.targetBindingId,
                requiredAuthMethodId: options.requiredAuthMethodId,
                requiredIntegrationId: options.requiredIntegrationId,
                authorizationNavigation: options.authorizationNavigation
              }
            },
            { provide: DialogRef, useValue: { close: closeDialog } }
          ]
        : []),
      {
        provide: XpertWorkspaceHomeComponent,
        useValue: {
          workspace,
          connectorSearchQuery,
          route: { snapshot: { queryParamMap: new Map(Object.entries(options?.desktopLink ?? {})) } }
        }
      },
      {
        provide: XpertConnectorService,
        useValue: connectorService
      },
      {
        provide: XpertWorkspaceService,
        useValue: { canManage: jest.fn(() => options?.canManage ?? true) }
      },
      {
        provide: ToastrService,
        useValue: toastr
      },
      {
        provide: Clipboard,
        useValue: clipboard
      }
    ]
  }).compileComponents()

  const fixture = TestBed.createComponent(XpertConnectorsComponent)
  fixture.detectChanges()
  await fixture.whenStable()

  return {
    fixture,
    component: fixture.componentInstance,
    connectorService,
    toastr,
    clipboard,
    connectorSearchQuery,
    closeDialog
  }
}

describe('XpertConnectorsComponent', () => {
  it.each(['oauth2', 'api_key'] as const)('pins any declared %s method and saved integration', async (type) => {
    const definition = integrationDefinition(type)
    const binding: ConnectorBinding = {
      ...workspaceBinding,
      authMethodId: 'other-method',
      appIntegrationId: 'previous-app'
    }
    const { fixture, component, connectorService } = await setup({
      definitions: [definition],
      bindings: [binding],
      targetBindingId: binding.id,
      requiredAuthMethodId: 'app-auth',
      requiredIntegrationId: 'saved-app'
    })
    const popup = jest.spyOn(window, 'open').mockReturnValue(createAuthorizationPopup().popup)
    fixture.detectChanges()
    await fixture.whenStable()
    expect(component.authMethodsFor(definition).map((method) => method.id)).toEqual(['app-auth'])
    expect(component.integrationForm()!.readonly()).toBe(true)
    expect(component.integrationForm()!.selection()).toEqual({ type: 'existing', integrationId: 'saved-app' })
    await component.connect(binding, definition)
    expect(connectorService.prepareIntegration).toHaveBeenCalledWith(binding.id, {
      authMethodId: 'app-auth',
      selection: { type: 'existing', integrationId: 'saved-app' }
    })
    expect(connectorService.connectBinding).toHaveBeenCalledWith(binding.id, { authMethodId: 'app-auth' })
    if (type === 'api_key') expect(popup).not.toHaveBeenCalled()
    fixture.destroy()
  })

  it.each(['active', 'pending'] as const)(
    'rechecks %s authorization constraints after loading the dialog',
    async (status) => {
      const definition = integrationDefinition('oauth2')
      const binding: ConnectorBinding = {
        ...workspaceBinding,
        authMethodId: 'app-auth',
        appIntegrationId: 'another-app',
        status
      }
      const { fixture, component, connectorService, closeDialog } = await setup({
        definitions: [definition],
        bindings: [binding],
        targetBindingId: binding.id,
        requiredAuthMethodId: 'app-auth',
        requiredIntegrationId: 'saved-app'
      })
      expect(component.errorMessage()).toBeTruthy()
      expect(closeDialog).not.toHaveBeenCalled()
      expect(connectorService.prepareIntegration).not.toHaveBeenCalled()
      expect(connectorService.connectBinding).not.toHaveBeenCalled()
      expect(connectorService.bindingAuthorizationStatus).not.toHaveBeenCalled()
      fixture.destroy()
    }
  )

  it('reuses a matching active connection without preparing credentials or restarting OAuth', async () => {
    const definition = integrationDefinition('oauth2')
    const binding: ConnectorBinding = {
      ...workspaceBinding,
      authMethodId: 'app-auth',
      appIntegrationId: 'saved-app',
      status: 'active'
    }
    const { fixture, component, connectorService, closeDialog } = await setup({
      definitions: [definition],
      bindings: [binding],
      targetBindingId: binding.id,
      requiredAuthMethodId: 'app-auth',
      requiredIntegrationId: 'saved-app'
    })
    expect(component.errorMessage()).toBeNull()
    expect(closeDialog).toHaveBeenCalledWith({ status: 'connected' })
    expect(connectorService.prepareIntegration).not.toHaveBeenCalled()
    expect(connectorService.connectBinding).not.toHaveBeenCalled()
    fixture.destroy()
  })

  it.each(['missing-method', 'other-method'])(
    'does not fall back when %s cannot use the required integration',
    async (requiredAuthMethodId) => {
      const definition = integrationDefinition('oauth2')
      const { fixture, component, connectorService } = await setup({
        definitions: [definition],
        bindings: [workspaceBinding],
        targetBindingId: workspaceBinding.id,
        requiredAuthMethodId,
        requiredIntegrationId: 'saved-app'
      })
      expect(component.errorMessage()).toBeTruthy()
      expect(component.authMethodsFor(definition)).toEqual([])
      expect(connectorService.prepareIntegration).not.toHaveBeenCalled()
      expect(connectorService.connectBinding).not.toHaveBeenCalled()
      fixture.destroy()
    }
  )

  it('rejects an altered saved integration selection before preparing credentials', async () => {
    const definition = integrationDefinition('oauth2')
    const { fixture, component, connectorService, toastr } = await setup({
      definitions: [definition],
      bindings: [workspaceBinding],
      targetBindingId: workspaceBinding.id,
      requiredAuthMethodId: 'app-auth',
      requiredIntegrationId: 'saved-app'
    })
    fixture.detectChanges()
    await fixture.whenStable()
    jest
      .spyOn(component.integrationForm()!, 'selection')
      .mockReturnValue({ type: 'existing', integrationId: 'another-app' })
    await component.connect(workspaceBinding, definition)
    expect(toastr.error).toHaveBeenCalledWith('XP.Xpert.ConnectorIntegrationUnavailable')
    expect(connectorService.prepareIntegration).not.toHaveBeenCalled()
    expect(connectorService.connectBinding).not.toHaveBeenCalled()
    fixture.destroy()
  })

  it('reuses the existing dialog and remembered application when reconnecting', async () => {
    const definition: ConnectorStrategyDefinition = {
      ...githubDefinition,
      authMethods: [
        {
          id: 'github-app-oauth',
          type: 'oauth2',
          label: 'OAuth',
          appCredentials: {
            integration: {
              provider: 'github',
              fields: [
                { name: 'clientId', label: 'Client ID', required: true },
                { name: 'clientSecret', label: 'Secret', secret: true, required: true }
              ]
            }
          }
        }
      ]
    }
    const binding: ConnectorBinding = { ...githubBinding, appIntegrationId: 'saved-app', status: 'error' }
    const { fixture, component, connectorService } = await setup({ definitions: [definition], bindings: [binding] })
    jest.spyOn(window, 'open').mockReturnValue(createAuthorizationPopup().popup)
    component.quickConnect(definition)
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    expect(connectorService.connectBinding).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('Saved GitHub application')
    expect(component.integrationForm()!.callbackUrl).toBe('http://localhost:3000/api/connector/oauth/callback')
    await component.connect(binding, definition)
    expect(connectorService.prepareIntegration).toHaveBeenCalledWith(binding.id, {
      authMethodId: 'github-app-oauth',
      selection: { type: 'existing', integrationId: 'saved-app' }
    })
    expect(connectorService.connectBinding).toHaveBeenCalledWith(binding.id, { authMethodId: 'github-app-oauth' })
    fixture.destroy()
  })

  it.each([
    { label: 'GitHub', expectedName: /^GitHub-[A-F0-9]{8}$/ },
    { label: 'G'.repeat(100), expectedName: /^G{91}-[A-F0-9]{8}$/ }
  ])(
    'automatically names an application for $label without a name field and reuses it after OAuth fails',
    async ({ label, expectedName }) => {
      const definition: ConnectorStrategyDefinition = {
        ...githubDefinition,
        label,
        authMethods: [
          {
            id: 'github-app-oauth',
            type: 'oauth2',
            label: 'OAuth',
            appCredentials: {
              integration: {
                provider: 'github',
                fields: [
                  { name: 'clientId', label: 'Client ID', required: true },
                  { name: 'clientSecret', label: 'Secret', secret: true, required: true }
                ]
              }
            }
          }
        ]
      }
      const { fixture, component, connectorService } = await setup({ definitions: [definition] })
      jest.spyOn(window, 'open').mockReturnValue(createAuthorizationPopup().popup)
      connectorService.connectBinding.mockImplementation(() => {
        throw new Error('OAuth temporarily unavailable')
      })
      component.quickConnect(definition)
      fixture.detectChanges()
      await fixture.whenStable()
      const form = component.integrationForm()!
      form.configure('new')
      fixture.detectChanges()
      expect(document.querySelector('[data-integration-field=clientSecret]')?.getAttribute('autocomplete')).toBe(
        'new-password'
      )
      expect(
        Array.from(document.querySelectorAll('[data-integration-field]'), (input) =>
          input.getAttribute('data-integration-field')
        )
      ).toEqual(['clientId', 'clientSecret'])
      form.form.patchValue({ clientId: 'client', clientSecret: 'private-secret' })
      const selection = form.selection()
      expect(selection).toEqual({
        type: 'new',
        requestId: expect.any(String),
        name: expect.stringMatching(expectedName),
        values: { clientId: 'client', clientSecret: 'private-secret' }
      })
      expect(form.selection()).toEqual(selection)
      await component.connect(null, definition)
      fixture.detectChanges()
      await fixture.whenStable()
      expect(connectorService.createBinding).toHaveBeenCalledTimes(1)
      expect(connectorService.prepareIntegration.mock.calls[0]).toEqual([
        workspaceBinding.id,
        {
          authMethodId: 'github-app-oauth',
          selection: {
            type: 'new',
            requestId: expect.any(String),
            name: expect.stringMatching(expectedName),
            values: { clientId: 'client', clientSecret: 'private-secret' }
          }
        }
      ])
      expect(form.mode()).toBe('existing')
      expect(form.form.controls.clientSecret).toBeUndefined()
      expect(component.bindingFor(definition)?.appIntegrationId).toBe('saved-app')
      await component.connect(component.bindingFor(definition), definition)
      expect(connectorService.createBinding).toHaveBeenCalledTimes(1)
      expect(connectorService.prepareIntegration).toHaveBeenLastCalledWith(workspaceBinding.id, {
        authMethodId: 'github-app-oauth',
        selection: { type: 'existing', integrationId: 'saved-app' }
      })
      expect(connectorService.connectBinding).toHaveBeenLastCalledWith(workspaceBinding.id, {
        authMethodId: 'github-app-oauth'
      })
      fixture.destroy()
    }
  )

  it('requires application selection before creating a binding or opening OAuth', async () => {
    const definition: ConnectorStrategyDefinition = {
      ...githubDefinition,
      authMethods: [
        {
          id: 'github-app-oauth',
          type: 'oauth2',
          label: 'OAuth',
          appCredentials: { integration: { provider: 'github', fields: [] } }
        }
      ]
    }
    const { fixture, component, connectorService } = await setup({ definitions: [definition] })
    const popup = jest.spyOn(window, 'open').mockReturnValue(null)
    component.quickConnect(definition)
    fixture.detectChanges()
    await fixture.whenStable()
    await component.connect(null, definition)
    expect(connectorService.createBinding).not.toHaveBeenCalled()
    expect(connectorService.prepareIntegration).not.toHaveBeenCalled()
    expect(popup).not.toHaveBeenCalled()
    fixture.destroy()
  })

  it('automatically enters Desktop OAuth in the current browser tab without a second click or popup', async () => {
    const openSpy = jest.spyOn(window, 'open').mockReturnValue(null)
    const { fixture, connectorService } = await setup({
      targetBindingId: workspaceBinding.id,
      authorizationNavigation: 'current-tab',
      bindings: [workspaceBinding],
      connectResponse: {
        status: 'pending',
        connector: { ...workspaceBinding, status: 'pending' },
        authorizationUrl: 'https://accounts.example.com/oauth/start'
      }
    })
    await fixture.whenStable()
    expect(connectorService.connectBinding).toHaveBeenCalledTimes(1)
    expect(navigateConnectorAuthorization).toHaveBeenCalledWith('https://accounts.example.com/oauth/start')
    expect(openSpy).not.toHaveBeenCalled()
    fixture.destroy()
  })

  it('connects only the requested workspace binding in a host dialog', async () => {
    jest.spyOn(window, 'open').mockReturnValue(null)
    const { fixture, connectorService, closeDialog } = await setup({
      targetBindingId: 'workspace-binding',
      bindings: [workspaceBinding, githubBinding],
      definitions: [connectorDefinition, githubDefinition]
    })
    await fixture.whenStable()
    // The host connection also refreshes bindings before closing its dialog.
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    expect(connectorService.connectBinding).toHaveBeenCalledWith('workspace-binding', { authMethodId: 'oauth2' })
    expect(connectorService.connectBinding).toHaveBeenCalledTimes(1)
    expect(closeDialog).toHaveBeenCalledWith({ status: 'connected' })
    expect(fixture.nativeElement.querySelector('[data-connector-grid]')).toBeNull()
    fixture.destroy()
  })

  it('opens the existing credential form when a binding needs configuration', async () => {
    const { fixture, component, connectorService } = await setup({
      targetBindingId: githubBinding.id,
      bindings: [workspaceBinding, githubBinding],
      definitions: [connectorDefinition, githubDefinition]
    })
    await fixture.whenStable()
    fixture.detectChanges()
    expect(component.selectedDefinition()?.provider).toBe('github')
    expect(connectorService.connectBinding).not.toHaveBeenCalled()
    expect(fixture.nativeElement.querySelector('[data-connector-dialog]')).not.toBeNull()
    expect(fixture.nativeElement.querySelector('[data-connector-grid]')).toBeNull()
    fixture.destroy()
  })

  afterEach(() => {
    TestBed.resetTestingModule()
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  it('loads workspace definitions and bindings through the scope-aware APIs', async () => {
    const { component, connectorService, fixture } = await setup({ bindings: [workspaceBinding] })

    await component.load('workspace-1')

    expect(connectorService.scopedDefinitions).toHaveBeenCalledWith('workspace', 'workspace-1')
    expect(connectorService.listBindings).toHaveBeenCalledWith('workspace', 'workspace-1')
    expect(component.bindingFor(connectorDefinition)).toEqual(workspaceBinding)
    fixture.destroy()
  })

  it('connects an unconfigured Workspace connector in one action without enable or delete controls', async () => {
    jest.spyOn(window, 'open').mockReturnValue(null)
    const { component, connectorService, fixture } = await setup({ definitions: [connectorDefinition] })
    component.openConnectorDialog(connectorDefinition)
    fixture.detectChanges()

    const host = document.body
    const connectButton = host.querySelector<HTMLButtonElement>('[data-connector-action="connect"]')
    const text = host.textContent
    expect(connectButton).not.toBeNull()
    expect(host.querySelector('[data-connector-action="create"]')).toBeNull()
    expect(host.querySelector('[data-connector-action="delete"]')).toBeNull()
    expect(text).not.toContain('XP.Xpert.ConnectorEnable')
    expect(text).not.toContain('XP.Xpert.ConnectorAuthorizationMode')
    expect(text).not.toContain('XP.Xpert.ConnectorPersonalAuthorization')
    expect(text).not.toContain('XP.Xpert.ConnectorSharedAuthorization')

    connectButton?.click()
    await fixture.whenStable()

    expect(connectorService.connect).toHaveBeenCalledWith('workspace-1', 'example', { authMethodId: 'oauth2' })
    expect(component.bindingFor(connectorDefinition)?.status).toBe('active')
    fixture.destroy()
  })

  it('keeps providers without an authorizationModes declaration shared-only', async () => {
    jest.spyOn(window, 'open').mockReturnValue(null)
    const { component, connectorService, fixture } = await setup({
      definitions: [legacyDefinition],
      connectResponse: {
        status: 'active',
        connector: { ...workspaceBinding, provider: 'legacy', status: 'active' }
      }
    })
    component.definitions.set([legacyDefinition])
    component.bindings.set([])
    connectorService.listBindings.mockReturnValueOnce(
      of([{ ...workspaceBinding, provider: 'legacy', status: 'active' as const }])
    )

    await component.connect(null, legacyDefinition)

    expect(connectorService.connect).toHaveBeenCalledWith('workspace-1', 'legacy', { authMethodId: 'oauth2' })
    expect(component.bindingFor(legacyDefinition)?.authorizationMode).toBe('shared')

    component.openConnectorDialog(legacyDefinition)
    fixture.detectChanges()
    expect(document.body.textContent).not.toContain('XP.Xpert.ConnectorAuthorizationMode')
    fixture.destroy()
  })

  it('does not expose authorization modes in Workspace when a provider supports multiple Project modes', async () => {
    const { component, fixture } = await setup({ definitions: [connectorDefinition] })

    component.openConnectorDialog(connectorDefinition)
    fixture.detectChanges()

    const text = document.body.textContent
    expect(text).not.toContain('XP.Xpert.ConnectorAuthorizationMode')
    expect(text).not.toContain('XP.Xpert.ConnectorPersonalAuthorization')
    expect(text).not.toContain('XP.Xpert.ConnectorSharedAuthorization')
    fixture.destroy()
  })

  it('keeps authorization mode presentation hidden for an existing Workspace binding', async () => {
    const { component, fixture } = await setup({
      definitions: [connectorDefinition],
      bindings: [workspaceBinding]
    })
    component.openConnectorDialog(connectorDefinition)
    fixture.detectChanges()

    const host = document.body
    const connectButton = host.querySelector<HTMLButtonElement>('[data-connector-action="connect"]')
    expect(host.textContent).not.toContain('XP.Xpert.ConnectorAuthorizationMode')
    expect(host.textContent).not.toContain('XP.Xpert.ConnectorSharedAuthorization')
    expect(connectButton?.textContent).toContain('XP.Xpert.ConnectorConnect')
    expect(connectButton?.textContent).not.toContain('XP.Xpert.ConnectorConnectSharedAccount')
    fixture.destroy()
  })

  it('keeps OAuth authorization and polling attached to the selected binding', async () => {
    const { popup, navigate, focus } = createAuthorizationPopup()
    const openSpy = jest.spyOn(window, 'open').mockReturnValue(popup)
    const pendingWorkspaceBinding = { ...workspaceBinding, status: 'pending' as const }
    const { component, connectorService, fixture } = await setup({
      bindings: [workspaceBinding],
      connectResponse: {
        status: 'pending',
        connector: pendingWorkspaceBinding,
        authorizationUrl: 'https://accounts.example.com/oauth/start',
        stateExpiresAt: '2026-01-01T00:00:00.000Z',
        pollIntervalSeconds: 5
      }
    })
    component.definitions.set([connectorDefinition])
    component.bindings.set([workspaceBinding])

    await component.connect(workspaceBinding, connectorDefinition)

    expect(connectorService.connectBinding).toHaveBeenCalledWith('workspace-binding', { authMethodId: 'oauth2' })
    expect(component.pendingAuthorizationUrl(pendingWorkspaceBinding)).toBe('https://accounts.example.com/oauth/start')
    expect(openSpy).toHaveBeenCalledWith('', '_blank')
    expect(navigate).toHaveBeenCalledWith('https://accounts.example.com/oauth/start')
    expect(focus).toHaveBeenCalled()
    expect(popup.opener).toBeNull()
    fixture.destroy()
  })

  it('recovers pending authorization without opening a popup from polling', async () => {
    const openSpy = jest.spyOn(window, 'open').mockReturnValue(null)
    const pendingBinding = { ...workspaceBinding, status: 'pending' as const }
    const { component, connectorService, fixture } = await setup({
      bindings: [],
      pollResponse: {
        connector: pendingBinding,
        authorizationUrl: 'https://accounts.example.com/oauth/start',
        stateExpiresAt: '2026-01-01T00:00:00.000Z',
        pollIntervalSeconds: 5
      }
    })
    connectorService.listBindings.mockReturnValueOnce(of([pendingBinding]))

    await component.load('workspace-1')

    expect(connectorService.bindingAuthorizationStatus).toHaveBeenCalledWith('workspace-binding')
    expect(component.pendingAuthorizationUrl(pendingBinding)).toBe('https://accounts.example.com/oauth/start')
    expect(openSpy).not.toHaveBeenCalled()
    fixture.destroy()
  })

  it("does not close another binding's OAuth popup when embedded authorization is cancelled", async () => {
    const { popup, close } = createAuthorizationPopup()
    jest.spyOn(window, 'open').mockReturnValue(popup)
    const pendingWorkspaceBinding = { ...workspaceBinding, status: 'pending' as const }
    const pendingEmbeddedBinding = { ...embeddedBinding, status: 'pending' as const }
    const { component, connectorService, fixture } = await setup({
      definitions: [connectorDefinition, embeddedDefinition],
      bindings: [workspaceBinding, embeddedBinding],
      connectResponse: {
        status: 'pending',
        connector: pendingWorkspaceBinding,
        authorizationUrl: 'https://accounts.example.com/oauth/start',
        stateExpiresAt: '2026-01-01T00:00:00.000Z',
        pollIntervalSeconds: 5
      }
    })

    await component.connect(workspaceBinding, connectorDefinition)
    await component.cancelAuthorization(pendingEmbeddedBinding)

    expect(connectorService.cancelBindingAuthorization).toHaveBeenCalledWith('wecom-binding')
    expect(close).not.toHaveBeenCalled()
    fixture.destroy()
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('restores the compact connector catalog and opens binding controls in a dialog', async () => {
    const { fixture, component, connectorSearchQuery } = await setup({
      definitions: [githubDefinition, embeddedDefinition],
      bindings: [githubBinding, embeddedBinding]
    })
    fixture.detectChanges()

    const host = document.body
    const refreshSpy = jest.spyOn(component, 'refresh').mockImplementation()
    host.querySelector<HTMLButtonElement>('[data-connector-action="refresh"]')?.click()
    expect(refreshSpy).toHaveBeenCalledTimes(1)
    expect(host.querySelector('[data-connector-provider="wecom"]')).not.toBeNull()
    connectorSearchQuery.set('github')
    fixture.detectChanges()
    expect(host.querySelector('[data-connector-provider="wecom"]')).toBeNull()
    const card = host.querySelector<HTMLElement>('[data-connector-provider="github"]')
    expect(card).not.toBeNull()

    card?.querySelector<HTMLButtonElement>('[data-connector-action="open-details"]')?.click()
    fixture.detectChanges()

    expect(host.querySelector('[data-connector-dialog]')).not.toBeNull()
    expect(host.querySelector('[data-connector-action="connect"]')).not.toBeNull()
    expect(host.querySelector('[data-credential-field="token"]')).not.toBeNull()
    fixture.destroy()
  })

  it('uses an auto-filling connector grid that follows the available width', async () => {
    const { fixture } = await setup({ definitions: [connectorDefinition, githubDefinition] })
    fixture.detectChanges()

    const grid = document.body.querySelector<HTMLElement>('[data-connector-grid]')
    expect(grid?.classList).toContain('grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))]')
    fixture.destroy()
  })

  it('shows an icon-only disconnect action on an active connector card', async () => {
    const { connectorService, fixture } = await setup({ bindings: [sharedBinding] })
    fixture.detectChanges()

    const host = document.body
    const disconnectButton = host.querySelector<HTMLButtonElement>(
      '[data-connector-provider="example"] [data-connector-action="disconnect"]'
    )
    expect(disconnectButton).not.toBeNull()
    expect(disconnectButton?.textContent?.trim()).toBe('')

    disconnectButton?.click()
    await fixture.whenStable()

    expect(connectorService.disconnect).toHaveBeenCalledWith('workspace-1', 'shared-binding')
    fixture.destroy()
  })

  it('does not expose binding removal in the pending QR dialog', async () => {
    const pendingBinding = { ...embeddedBinding, status: 'pending' as const }
    const { component, fixture } = await setup({
      definitions: [embeddedDefinition],
      bindings: [pendingBinding],
      pollResponse: {
        connector: pendingBinding,
        authorizationUrl: 'https://accounts.example.com/wecom/device',
        stateExpiresAt: '2026-01-01T00:00:00.000Z',
        pollIntervalSeconds: 5
      }
    })
    await component.load('workspace-1')
    component.openConnectorDialog(embeddedDefinition)
    fixture.detectChanges()

    expect(document.body.querySelector('[data-connector-action="delete"]')).toBeNull()
    expect(document.body.querySelector('[data-connector-action="cancel-authorization"]')).not.toBeNull()
    expect(document.body.querySelector('[data-connector-action="copy-authorization-url"]')).not.toBeNull()
    fixture.destroy()
  })

  it('copies and cancels the exact embedded binding authorization', async () => {
    const pendingBinding = { ...embeddedBinding, status: 'pending' as const }
    const { component, connectorService, clipboard, fixture } = await setup({
      definitions: [embeddedDefinition],
      bindings: [pendingBinding],
      pollResponse: {
        connector: pendingBinding,
        authorizationUrl: 'https://accounts.example.com/wecom/device',
        stateExpiresAt: '2026-01-01T00:00:00.000Z',
        pollIntervalSeconds: 5
      }
    })
    await component.load('workspace-1')
    component.openConnectorDialog(embeddedDefinition)
    fixture.detectChanges()
    const presentation = embeddedDefinition.authMethods?.[0].authorizationPresentation
    expect(presentation).toBeDefined()
    connectorService.listBindings.mockReturnValueOnce(of([{ ...pendingBinding, status: 'disconnected' }]))

    component.copyPendingAuthorizationUrl(pendingBinding, presentation!)
    await component.cancelAuthorization(pendingBinding)

    expect(clipboard.copy).toHaveBeenCalledWith('https://accounts.example.com/wecom/device')
    expect(connectorService.cancelBindingAuthorization).toHaveBeenCalledWith('wecom-binding')
    expect(component.pendingAuthorizationUrl(pendingBinding)).toBeFalsy()
    expect(component.selectedProvider()).toBeNull()
    fixture.destroy()
  })

  it('keeps the retry URL when scoped authorization cancellation fails', async () => {
    const pendingBinding = { ...embeddedBinding, status: 'pending' as const }
    const { component, connectorService, fixture, toastr } = await setup({
      definitions: [embeddedDefinition],
      bindings: [pendingBinding],
      pollResponse: {
        connector: pendingBinding,
        authorizationUrl: 'https://accounts.example.com/wecom/device',
        stateExpiresAt: '2026-01-01T00:00:00.000Z',
        pollIntervalSeconds: 5
      }
    })
    await component.load('workspace-1')
    connectorService.cancelBindingAuthorization.mockReturnValueOnce(throwError(() => new Error('cancel failed')))

    await component.cancelAuthorization(pendingBinding)

    expect(component.pendingAuthorizationUrl(pendingBinding)).toBe('https://accounts.example.com/wecom/device')
    expect(toastr.error).toHaveBeenCalledWith('cancel failed')
    fixture.destroy()
  })

  it('keeps embedded authorization inside the restored dialog', async () => {
    const openSpy = jest.spyOn(window, 'open')
    const pendingBinding = { ...embeddedBinding, status: 'pending' as const }
    const { component, fixture } = await setup({
      definitions: [embeddedDefinition],
      bindings: [embeddedBinding],
      connectResponse: {
        status: 'pending',
        connector: pendingBinding,
        authorizationUrl: 'https://accounts.example.com/wecom/device',
        stateExpiresAt: '2026-01-01T00:00:00.000Z',
        pollIntervalSeconds: 5
      }
    })
    fixture.detectChanges()

    const host = document.body
    host
      .querySelector<HTMLButtonElement>('[data-connector-provider="wecom"] [data-connector-action="open-details"]')
      ?.click()
    await component.connect(embeddedBinding, embeddedDefinition)
    fixture.detectChanges()

    expect(openSpy).not.toHaveBeenCalled()
    expect(host.querySelector('[data-connector-authorization-qr]')).not.toBeNull()
    expect(host.querySelector('[data-connector-action="cancel-authorization"]')).not.toBeNull()
    expect(host.querySelector('[data-connector-action="copy-authorization-url"]')).not.toBeNull()
    fixture.destroy()
  })

  it.each([
    ['workspace-1', 'org-1', true, 'github'],
    ['workspace-1', 'org-2', true, null],
    ['workspace-2', 'org-1', true, null],
    ['workspace-1', 'org-1', false, null]
  ] as const)(
    'checks the desktop provider target and management grant (%s, %s, %s)',
    async (workspaceId, organizationId, canManage, expected) => {
      const { component, fixture } = await setup({
        canManage,
        definitions: [githubDefinition],
        desktopLink: { provider: 'github', workspaceId, organizationId }
      })
      expect(component.selectedProvider()).toBe(expected)
      fixture.destroy()
    }
  )

  it('keeps shared credential management restricted to workspace managers', async () => {
    const { component, connectorService, fixture } = await setup({ canManage: false, bindings: [sharedBinding] })
    component.definitions.set([connectorDefinition])
    component.bindings.set([sharedBinding])
    component.openConnectorDialog(connectorDefinition)
    fixture.detectChanges()

    await component.connect(sharedBinding, connectorDefinition)
    await component.disconnect(sharedBinding)

    expect(connectorService.connectBinding).not.toHaveBeenCalled()
    expect(connectorService.disconnect).not.toHaveBeenCalled()
    const host = document.body
    expect(host.textContent).not.toContain('XP.Xpert.ConnectorAuthorizationMode')
    expect(host.textContent).not.toContain('XP.Xpert.ConnectorSharedAuthorization')
    expect(host.textContent).toContain('XP.Xpert.ConnectorsReadonly')
    expect(host.querySelector('[data-connector-action="delete"]')).toBeNull()
    fixture.destroy()
  })

  it('shows only disconnect for an active Workspace connector', async () => {
    const { component, connectorService, fixture } = await setup({ bindings: [sharedBinding] })
    component.definitions.set([connectorDefinition])
    component.bindings.set([sharedBinding])
    component.openConnectorDialog(connectorDefinition)
    fixture.detectChanges()

    const host = document.body
    const disconnectButton = host.querySelector<HTMLButtonElement>('[data-connector-action="disconnect"]')
    expect(disconnectButton).not.toBeNull()
    expect(host.querySelector('[data-connector-action="connect"]')).toBeNull()
    expect(host.querySelector('[data-connector-action="delete"]')).toBeNull()

    disconnectButton?.click()
    await fixture.whenStable()

    expect(connectorService.disconnect).toHaveBeenCalledWith('workspace-1', 'shared-binding')
    fixture.destroy()
  })

  it('keeps a disconnected Workspace connector available for reconnect without delete controls', async () => {
    const { component, fixture } = await setup({ bindings: [workspaceBinding] })
    component.definitions.set([connectorDefinition])
    component.bindings.set([workspaceBinding])
    component.openConnectorDialog(connectorDefinition)
    fixture.detectChanges()

    const host = document.body
    expect(host.querySelector('[data-connector-action="connect"]')).not.toBeNull()
    expect(host.querySelector('[data-connector-action="delete"]')).toBeNull()
    fixture.destroy()
  })

  it('connects directly from the card plus button when no credentials are required', async () => {
    jest.spyOn(window, 'open').mockReturnValue(null)
    const { component, connectorService, fixture } = await setup({ definitions: [connectorDefinition] })
    fixture.detectChanges()

    const host = document.body
    host
      .querySelector<HTMLButtonElement>('[data-connector-provider="example"] [data-connector-action="quick-connect"]')
      ?.click()
    await fixture.whenStable()

    expect(connectorService.connect).toHaveBeenCalledWith('workspace-1', 'example', { authMethodId: 'oauth2' })
    expect(component.selectedProvider()).toBeNull()
    expect(component.bindingFor(connectorDefinition)?.status).toBe('active')
    fixture.destroy()
  })

  it('opens the dialog from the card plus button when required credentials are missing', async () => {
    const { component, connectorService, fixture } = await setup({ definitions: [githubDefinition] })
    fixture.detectChanges()

    const host = document.body
    host
      .querySelector<HTMLButtonElement>('[data-connector-provider="github"] [data-connector-action="quick-connect"]')
      ?.click()
    fixture.detectChanges()

    expect(component.selectedProvider()).toBe('github')
    expect(host.querySelector('[data-connector-dialog]')).not.toBeNull()
    expect(connectorService.connect).not.toHaveBeenCalled()
    fixture.destroy()
  })

  it('shows provider credential forms before the first connection and connects without enable', async () => {
    const openSpy = jest.spyOn(window, 'open')
    const { component, connectorService, fixture, toastr } = await setup({
      definitions: [githubDefinition],
      bindings: [],
      connectResponse: {
        status: 'active',
        connector: { ...githubBinding, status: 'active' }
      }
    })
    component.definitions.set([githubDefinition])
    component.bindings.set([])
    component.openConnectorDialog(githubDefinition)
    component.selectAuthMethod(null, githubDefinition, 'pat')
    fixture.detectChanges()
    const form = component.formFor(null, githubDefinition)

    expect(document.body.querySelector('[data-credential-field="token"]')).not.toBeNull()

    await component.connect(null, githubDefinition)
    expect(form.controls.token.touched).toBe(true)
    expect(connectorService.connect).not.toHaveBeenCalled()
    expect(toastr.error).toHaveBeenCalledWith('XP.Xpert.ConnectorCredentialsRequired', 'XP.TOASTR.TITLE.ERROR', {
      Default: 'Complete the required authentication fields before connecting.'
    })

    form.controls.token.setValue('github_pat_test')
    await component.connect(null, githubDefinition)

    expect(connectorService.connect).toHaveBeenCalledWith('workspace-1', 'github', {
      authMethodId: 'pat',
      values: { token: 'github_pat_test' }
    })
    expect(openSpy).not.toHaveBeenCalled()
    fixture.destroy()
  })
})

describe('BosiConnectorsComponent', () => {
  afterEach(() => TestBed.resetTestingModule())

  it('renders the workspace connector component without binding child state on the wrapper', async () => {
    TestBed.resetTestingModule()
    await TestBed.configureTestingModule({
      imports: [BosiConnectorsComponent]
    })
      .overrideComponent(BosiConnectorsComponent, {
        set: { imports: [StubXpertConnectorsComponent] }
      })
      .compileComponents()

    const fixture = TestBed.createComponent(BosiConnectorsComponent)
    fixture.detectChanges()

    expect(document.body.querySelector('xpert-connectors')).not.toBeNull()
    fixture.destroy()
  })
})

import { ModelAccessService } from '../../../../@core/services/model-access.service'
import { Dialog } from '@angular/cdk/dialog'
import { TestBed } from '@angular/core/testing'
import { provideRouter } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { AiModelTypeEnum, IAiProviderEntity, ICopilot, ModelAccessOwnershipScopeEnum } from '@xpert-ai/contracts'
import { planModel } from './plan-connections.fixture'
import { of, Subject, throwError } from 'rxjs'
import { CopilotProviderService, CopilotServerService, Store, ToastrService } from '../../../../@core'
import { CopilotBasicComponent } from './basic.component'
import { PluginAPIService } from '../../../../@core/state'

describe('model provider overview', () => {
  const schema = { provider: 'provider', label: { en_US: 'Provider' } } as IAiProviderEntity
  const connection = {
    id: 'connection',
    name: 'Production',
    organizationId: 'org',
    enabled: true,
    modelProvider: { id: 'provider-id', providerName: 'provider' }
  } as ICopilot
  const owned: ICopilot = {
    ...connection,
    id: 'owned',
    name: 'Private',
    visibility: 'private',
    createdById: 'me',
    modelProvider: { ...connection.modelProvider, id: 'private-provider' }
  }
  function setup(canEditShared = true, render = false) {
    const access = { getCatalog: jest.fn().mockReturnValue(of({ items: [] })) }
    const server = {
      getCopilotModels: jest.fn().mockReturnValue(of([])),
      refreshAiProviders: jest.fn().mockResolvedValue([schema]),
      getAllInOrg: jest.fn().mockReturnValue(of({ items: canEditShared ? [connection] : [owned] })),
      update: jest.fn().mockReturnValue(of(connection)),
      refresh: jest.fn()
    }
    const providers = {
      getModels: jest
        .fn()
        .mockReturnValue(of({ builtin: [{ model: 'chat', model_type: AiModelTypeEnum.LLM }], custom: [] }))
    }
    const dialog = { open: jest.fn().mockReturnValue({ closed: of(undefined) }) }
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), CopilotBasicComponent],
      providers: [
        provideRouter([]),
        { provide: ModelAccessService, useValue: access },
        {
          provide: PluginAPIService,
          useValue: {
            getByNames: jest.fn().mockReturnValue(of([])),
            getLatestVersions: jest.fn().mockReturnValue(of([]))
          }
        },
        { provide: CopilotServerService, useValue: server },
        { provide: CopilotProviderService, useValue: providers },
        { provide: Dialog, useValue: dialog },
        {
          provide: Store,
          useValue: {
            selectOrganizationId: () => of('org'),
            userRolePermissions$: of([]),
            hasPermission: () => canEditShared,
            user: { id: 'me' }
          }
        },
        { provide: ToastrService, useValue: { success: jest.fn(), error: jest.fn() } }
      ]
    })
    const fixture = render ? TestBed.createComponent(CopilotBasicComponent) : null
    return {
      fixture,
      component: fixture?.componentInstance ?? TestBed.runInInjectionContext(() => new CopilotBasicComponent()),
      server,
      providers,
      dialog,
      access
    }
  }
  afterEach(() => TestBed.resetTestingModule())
  it('changes the visible actions with the selected connection on the same provider', async () => {
    const { component, fixture, access, providers } = setup(false, true)
    access.getCatalog.mockReturnValue(
      of({ items: [{ ...planModel, ownershipScope: ModelAccessOwnershipScopeEnum.Organization, planIncluded: false }] })
    )
    const root: HTMLElement = fixture.nativeElement
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    expect(root.textContent).toContain('XP.Copilot.Management.Editable')
    expect(root.textContent).toContain('XP.Copilot.Management.ManageModels')
    expect(root.textContent).toContain('XP.Copilot.Management.AddProvider')
    expect(root.textContent).not.toContain('XP.Copilot.Management.DefaultModels')
    expect(root.textContent).not.toContain('XP.Copilot.Management.BulkReplace')
    expect(root.querySelector('xp-provider-marketplace')).toBeNull()
    component.choose(component.groups()[0], planModel.copilotId)
    fixture.detectChanges()
    expect(root.textContent).toContain('XP.Copilot.PlanConnections.ReadOnly')
    expect(root.textContent).not.toContain('XP.Copilot.Management.Editable')
    expect(root.textContent).not.toContain('XP.Copilot.Management.ManageModels')
    expect(root.textContent).not.toContain('XP.Copilot.PlanConnections.ReadOnlyHint')
    expect(root.querySelector('copilot-provider')).toBeNull()
    const expand = Array.from(root.querySelectorAll('xp-read-only-provider button')).find((button) =>
      button.textContent.includes('XP.Copilot.Management.ShowModels')
    )
    expect(expand).toBeDefined()
    expand.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    expect(root.querySelector('xp-read-only-provider tbody').textContent).toContain(planModel.model)
    expect(root.textContent).not.toContain('XP.Copilot.Management.ManageModels')
    expect(providers.getModels.mock.calls.every(([id]) => id === owned.modelProvider.id)).toBe(true)
  })
  it('lets viewers edit only their own connection and selects shared models without fetching their management data', async () => {
    const { component, providers, server, access, dialog } = setup(false)
    access.getCatalog.mockReturnValue(
      of({
        items: [
          {
            ...planModel,
            copilotId: connection.id,
            ownershipScope: ModelAccessOwnershipScopeEnum.Organization,
            planIncluded: false
          },
          {
            ...planModel,
            copilotId: owned.id,
            ownershipScope: ModelAccessOwnershipScopeEnum.Organization,
            planIncluded: false
          }
        ]
      })
    )
    await component.load()
    expect(component.connections()).toEqual([owned])
    expect(component.planSummary()).toEqual({ connections: 0, models: 0 })
    const group = component.groups()[0]
    expect(group.readOnlyConnections.map((item) => item.id)).toEqual([connection.id])
    expect(component.active(group)).toEqual(owned)
    component.choose(group, connection.id)
    expect(component.activeReadOnly(group)?.id).toBe(connection.id)
    expect(component.active(group)).toBeUndefined()
    expect(server.getAllInOrg).toHaveBeenCalled()
    expect(server.refreshAiProviders).toHaveBeenCalled()
    expect(providers.getModels).toHaveBeenCalledTimes(1)
    expect(providers.getModels).toHaveBeenCalledWith('private-provider')
    await component.editConnection(schema, connection)
    await component.toggleConnection(connection)
    await component.deleteConnection({ ...connection, enabled: false })
    await component.defaults()
    component.bulkReplace()
    expect(dialog.open).not.toHaveBeenCalled()
    expect(server.update).not.toHaveBeenCalled()
    await component.addProvider()
    expect(dialog.open).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ data: { selectOnly: true } }))
    await component.editConnection(schema, owned)
    expect(dialog.open).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ data: { provider: schema, providerId: owned.modelProvider.id, copilot: owned } })
    )
    await component.toggleConnection({ ...owned, enabled: false })
    expect(server.update).toHaveBeenCalledWith(owned.id, { enabled: true })
  })
  it('enforces owner and active organization boundaries even for shared editors', async () => {
    const { component, server, providers } = setup()
    server.getAllInOrg.mockReturnValue(
      of({
        items: [
          connection,
          owned,
          { ...owned, createdById: 'other' },
          { ...connection, organizationId: 'other' },
          { ...connection, organizationId: null }
        ]
      })
    )
    await component.load()
    expect(component.connections()).toEqual([connection, owned])
    expect(providers.getModels).toHaveBeenCalledTimes(2)
  })
  it('adds only membership metadata, preserves management counts, and switches to read-only plan models', async () => {
    const { component, access, providers, server } = setup()
    access.getCatalog.mockReturnValue(of({ items: [planModel] }))
    await component.load()
    await component.loadReadOnlyConnections()
    expect(component.count('configured')).toBe(1)
    expect(component.planSummary()).toEqual({ connections: 1, models: 1 })
    const group = component.groups()[0]
    component.choose(group, planModel.copilotId)
    expect(component.active(group)).toBeUndefined()
    expect(component.activeReadOnly(group)?.id).toBe(planModel.copilotId)
    expect(providers.getModels).toHaveBeenCalledTimes(1)
    expect(providers.getModels).toHaveBeenCalledWith('provider-id')
    expect(server.update).not.toHaveBeenCalled()
    component.search.set('shared connection')
    expect(component.filtered()).toHaveLength(1)
    expect(component.activeReadOnly(group)?.id).toBe(planModel.copilotId)
  })
  it('does not let a failed plan catalog block organization management or masquerade as an empty plan', async () => {
    const { component, access } = setup()
    access.getCatalog.mockReturnValue(throwError(() => new Error('Plan catalog unavailable')))
    await component.load()
    await component.loadReadOnlyConnections()
    expect(component.connections()).toEqual([connection])
    expect(component.readOnlyError()).toBe('Plan catalog unavailable')
    expect(component.readOnlyLoading()).toBe(false)
  })
  it('discards a late catalog response after an organization reload and retains catalog-only providers', async () => {
    const { component, access } = setup()
    const late = new Subject<{ items: (typeof planModel)[] }>()
    access.getCatalog.mockReturnValueOnce(late)
    const loading = component.loadReadOnlyConnections()
    access.getCatalog.mockReturnValue(of({ items: [{ ...planModel, provider: 'catalog-only' }] }))
    await component.load()
    await component.loadReadOnlyConnections()
    late.next({ items: [planModel] })
    late.complete()
    await loading
    expect(component.readOnlyConnections()[0].provider).toBe('catalog-only')
    expect(component.groups().find((group) => group.id === 'catalog-only')?.schema).toBeUndefined()
    expect(component.count('all')).toBe(2)
  })
  it('searches connection names and model IDs within a provider group', async () => {
    const { component } = setup()
    await component.load()
    component.search.set('production')
    expect(component.filtered()).toHaveLength(1)
    component.search.set('CHAT')
    expect(component.filtered()).toHaveLength(1)
    component.search.set('missing')
    expect(component.filtered()).toHaveLength(0)
  })
  it('marks catalog failures as errors without dropping the editable connection', async () => {
    const { component, providers } = setup()
    providers.getModels.mockReturnValue(throwError(() => new Error('Unavailable')))
    await component.load()
    expect(component.count('error')).toBe(1)
    expect(component.connections()).toEqual([connection])
    expect(component.loading()).toBe(false)
  })
  it('ignores late responses from an earlier organization load', async () => {
    const { component, server } = setup()
    const earlier = new Subject<{ items: ICopilot[] }>()
    server.getAllInOrg.mockReturnValueOnce(earlier)
    const pending = component.load()
    server.getAllInOrg.mockReturnValue(of({ items: [] }))
    await component.load()
    earlier.next({ items: [connection] })
    earlier.complete()
    await pending
    expect(component.connections()).toEqual([])
    expect(component.catalogs()).toEqual({})
  })
  it('switches only the viewed connection without persisting a default or enabled state', async () => {
    const { component, server, dialog } = setup()
    await component.load()
    const group = component.groups()[0]
    const other = { ...connection, id: 'test-connection', name: 'Test' }
    group.connections.push(other)
    component.search.set('production')
    component.choose(group, other.id)
    expect(component.active(group)).toBe(other)
    expect(server.update).not.toHaveBeenCalled()
    expect(dialog.open).not.toHaveBeenCalled()
    component.search.set('chat')
    expect(component.active(group)).toBe(connection)
  })
  it('edits the requested row even when another connection is being viewed', async () => {
    const { component, dialog } = setup()
    component.selected.set({ provider: connection.id })
    const other = {
      ...connection,
      id: 'test-connection',
      modelProvider: { ...connection.modelProvider, id: 'test-provider' }
    }
    await component.editConnection(schema, other)
    expect(dialog.open).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        data: { provider: schema, providerId: 'test-provider', copilot: other }
      })
    )
    expect(component.selected()).toEqual({ provider: connection.id })
  })
  it('does not disable a connection when its impact dialog is cancelled', async () => {
    const { component, server, dialog } = setup()
    await component.toggleConnection(connection)
    expect(dialog.open).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ data: connection }))
    expect(server.update).not.toHaveBeenCalled()
  })
  it('keeps connections and selection when deletion is cancelled', async () => {
    const { component, server } = setup()
    const disabled = { ...connection, enabled: false }
    component.connections.set([disabled])
    component.selected.set({ provider: disabled.id })
    await component.deleteConnection(disabled)
    expect(component.connections()).toEqual([disabled])
    expect(component.selected()).toEqual({ provider: disabled.id })
    expect(server.refresh).not.toHaveBeenCalled()
  })
  it.each([true, false])(
    'refreshes persisted connections after deleting the selection (another=%s)',
    async (another) => {
      const { component, server, dialog } = setup()
      const disabled = { ...connection, enabled: false }
      const other = { ...connection, id: 'other' }
      const remaining = another ? [other] : []
      component.connections.set([disabled, ...remaining])
      component.selected.set({ provider: disabled.id })
      dialog.open.mockReturnValue({ closed: of(true) })
      server.getAllInOrg.mockReturnValue(of({ items: remaining }))
      await component.deleteConnection(disabled)
      expect(component.connections()).toEqual(remaining)
      expect(component.selected()).toEqual({})
      expect(component.active(component.groups()[0])).toEqual(remaining[0])
      await component.load()
      expect(component.connections()).toEqual(remaining)
      expect(server.update).not.toHaveBeenCalled()
    }
  )
})

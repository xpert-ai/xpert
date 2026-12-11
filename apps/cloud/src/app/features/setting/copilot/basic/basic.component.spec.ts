import { ModelAccessService } from '../../../../@core/services/model-access.service'
import { Dialog } from '@angular/cdk/dialog'
import { TestBed } from '@angular/core/testing'
import { TranslateModule } from '@ngx-translate/core'
import { AiModelTypeEnum, IAiProviderEntity, ICopilot } from '@xpert-ai/contracts'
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
    enabled: true,
    modelProvider: { id: 'provider-id', providerName: 'provider' }
  } as ICopilot
  function setup() {
    const access = { getCatalog: jest.fn().mockReturnValue(of({ items: [] })) }
    const server = {
      refreshAiProviders: jest.fn().mockResolvedValue([schema]),
      getAllInOrg: jest.fn().mockReturnValue(of({ items: [connection] })),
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
      imports: [TranslateModule.forRoot()],
      providers: [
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
        { provide: Store, useValue: { selectOrganizationId: () => of('org') } },
        { provide: ToastrService, useValue: { success: jest.fn(), error: jest.fn() } }
      ]
    })
    return {
      component: TestBed.runInInjectionContext(() => new CopilotBasicComponent()),
      server,
      providers,
      dialog,
      access
    }
  }
  afterEach(() => TestBed.resetTestingModule())
  it('adds only membership metadata, preserves management counts, and switches to read-only plan models', async () => {
    const { component, access, providers, server } = setup()
    access.getCatalog.mockReturnValue(of({ items: [planModel] }))
    await component.load()
    await component.loadPlanConnections()
    expect(component.count('configured')).toBe(1)
    expect(component.planModelCount()).toBe(1)
    const group = component.groups()[0]
    component.choose(group, planModel.copilotId)
    expect(component.active(group)).toBeUndefined()
    expect(component.activePlan(group)?.id).toBe(planModel.copilotId)
    expect(providers.getModels).toHaveBeenCalledTimes(1)
    expect(providers.getModels).toHaveBeenCalledWith('provider-id')
    expect(server.update).not.toHaveBeenCalled()
    component.search.set('shared connection')
    expect(component.filtered()).toHaveLength(1)
    expect(component.activePlan(group)?.id).toBe(planModel.copilotId)
  })
  it('does not let a failed plan catalog block organization management or masquerade as an empty plan', async () => {
    const { component, access } = setup()
    access.getCatalog.mockReturnValue(throwError(() => new Error('Plan catalog unavailable')))
    await component.load()
    await component.loadPlanConnections()
    expect(component.connections()).toEqual([connection])
    expect(component.planError()).toBe('Plan catalog unavailable')
    expect(component.planLoading()).toBe(false)
  })
  it('discards a late catalog response after an organization reload and retains catalog-only providers', async () => {
    const { component, access } = setup()
    const late = new Subject<{ items: (typeof planModel)[] }>()
    access.getCatalog.mockReturnValueOnce(late)
    const loading = component.loadPlanConnections()
    access.getCatalog.mockReturnValue(of({ items: [{ ...planModel, provider: 'catalog-only' }] }))
    await component.load()
    await component.loadPlanConnections()
    late.next({ items: [planModel] })
    late.complete()
    await loading
    expect(component.planConnections()[0].provider).toBe('catalog-only')
    expect(component.groups().find((group) => group.id === 'catalog-only')?.schema).toBeUndefined()
    expect(component.count('all')).toBe(1)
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

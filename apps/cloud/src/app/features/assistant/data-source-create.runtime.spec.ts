import { TestBed } from '@angular/core/testing'
import { createEnvironmentInjector, EnvironmentInjector, runInInjectionContext } from '@angular/core'
import { PermissionsEnum } from '@xpert-ai/contracts'
import { Dialog } from '@angular/cdk/dialog'
import { EMPTY, Subject, of } from 'rxjs'
import { DataSourceTypesService } from '../../@core/state/data-source-types.service'
import { Store } from '../../@core/state/store.service'
import {
  ViewClientCommandContext,
  ViewClientCommandRegistry
} from '../../@shared/view-extension/view-client-command-registry.service'
import { injectDataSourceCreateCommand } from './data-source-create.runtime'
import { XpDataSourceCreationComponent } from '../setting/data-sources/creation/creation.component'

import { XpDataSourceEditComponent } from '../setting/data-sources/edit/edit.component'

jest.mock('../setting/data-sources/edit/edit.component', () => ({ XpDataSourceEditComponent: class {} }))
jest.mock('../setting/data-sources/creation/creation.component', () => ({ XpDataSourceCreationComponent: class {} }))
beforeEach(() =>
  TestBed.configureTestingModule({
    providers: [
      {
        provide: DataSourceTypesService,
        useValue: {
          getAll: () => of([{ id: '80c3f8c2-1f86-40df-b94c-70263d6d9991', name: 'Postgres', type: 'postgres' }])
        }
      }
    ]
  })
)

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

describe('Platform data source dialog integration', () => {
  it('passes a registered type to the existing dialog and rejects unavailable types', async () => {
    const typeId = '80c3f8c2-1f86-40df-b94c-70263d6d9991'
    const open = jest.fn(() => ({ closed: of(undefined), close: jest.fn() }))
    TestBed.configureTestingModule({
      providers: [
        {
          provide: Store,
          useValue: { user$: EMPTY, activeScope$: EMPTY, userRolePermissions$: EMPTY, hasPermission: () => true }
        },
        { provide: Dialog, useValue: { open } }
      ]
    })
    const host = createEnvironmentInjector([], TestBed.inject(EnvironmentInjector))
    runInInjectionContext(host, injectDataSourceCreateCommand)
    const registry = TestBed.inject(ViewClientCommandRegistry)
    await expect(registry.execute('platform.data-source.create', { typeId }, context)).resolves.toMatchObject({
      status: 'cancelled'
    })
    expect(open).toHaveBeenCalledWith(XpDataSourceCreationComponent, expect.objectContaining({ data: { typeId } }))
    await expect(
      registry.execute('platform.data-source.create', { typeId: 'f3f59af2-4415-4613-a83b-088e99c00f34' }, context)
    ).rejects.toThrow('Data source type is unavailable.')
    expect(open).toHaveBeenCalledTimes(1)
    host.destroy()
  })

  it('opens the existing platform creation dialog once and returns its saved id', async () => {
    const closed = new Subject<{ id: string } | undefined>()
    const open = jest.fn(() => ({ closed, close: () => closed.next(undefined) }))
    const hasPermission = jest.fn(() => true)
    TestBed.configureTestingModule({
      providers: [
        { provide: Store, useValue: { user$: EMPTY, activeScope$: EMPTY, userRolePermissions$: EMPTY, hasPermission } },
        { provide: Dialog, useValue: { open } }
      ]
    })
    const host = createEnvironmentInjector([], TestBed.inject(EnvironmentInjector))
    runInInjectionContext(host, injectDataSourceCreateCommand)
    const registry = TestBed.inject(ViewClientCommandRegistry)
    const first = registry.execute('platform.data-source.create', {}, context)
    const second = registry.execute('platform.data-source.create', {}, context)
    // Another view requesting a specific type must not receive the generic dialog's saved id.
    await expect(
      registry.execute(
        'platform.data-source.create',
        {
          typeId: '80c3f8c2-1f86-40df-b94c-70263d6d9991'
        },
        context
      )
    ).resolves.toMatchObject({ status: 'cancelled' })
    await Promise.resolve()
    await Promise.resolve()
    expect(open).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledWith(
      XpDataSourceCreationComponent,
      expect.objectContaining({
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 32px)'
      })
    )
    expect(hasPermission).toHaveBeenCalledWith(PermissionsEnum.DATA_SOURCE_EDIT)
    closed.next({ id: 'created-source' })
    await expect(first).resolves.toEqual({ success: true, status: 'created', dataSourceId: 'created-source' })
    await expect(second).resolves.toEqual({ success: true, status: 'created', dataSourceId: 'created-source' })
    host.destroy()
    expect(await registry.execute('platform.data-source.create', {}, context)).toMatchObject({ code: 'unsupported' })
  })
})

describe('Platform data source edit dialog integration', () => {
  const id = '28c84475-9074-45d2-8f0e-715381086722'
  it('reuses the platform edit dialog with the source id and closes it on host destruction', async () => {
    const closed = new Subject<boolean | undefined>()
    const close = jest.fn(() => closed.next(undefined))
    const open = jest.fn(() => ({ closed, close }))
    TestBed.configureTestingModule({
      providers: [
        {
          provide: Store,
          useValue: { user$: EMPTY, activeScope$: EMPTY, userRolePermissions$: EMPTY, hasPermission: () => true }
        },
        { provide: Dialog, useValue: { open } }
      ]
    })
    const host = createEnvironmentInjector([], TestBed.inject(EnvironmentInjector))
    runInInjectionContext(host, injectDataSourceCreateCommand)
    const registry = TestBed.inject(ViewClientCommandRegistry)
    const first = registry.execute('platform.data-source.edit', { dataSourceId: id }, context)
    const second = registry.execute('platform.data-source.edit', { dataSourceId: id }, context)
    await Promise.resolve()
    await Promise.resolve()
    expect(open).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledWith(XpDataSourceEditComponent, expect.objectContaining({ data: { id } }))
    host.destroy()
    expect(close).toHaveBeenCalledTimes(1)
    await expect(first).resolves.toMatchObject({ status: 'cancelled' })
    await expect(second).resolves.toMatchObject({ status: 'cancelled' })
  })
  it('does not open a lazy-loaded dialog if permission is revoked before it is ready', async () => {
    let allowed = true
    const open = jest.fn()
    TestBed.configureTestingModule({
      providers: [
        {
          provide: Store,
          useValue: { user$: EMPTY, activeScope$: EMPTY, userRolePermissions$: EMPTY, hasPermission: () => allowed }
        },
        { provide: Dialog, useValue: { open } }
      ]
    })
    const host = createEnvironmentInjector([], TestBed.inject(EnvironmentInjector))
    runInInjectionContext(host, injectDataSourceCreateCommand)
    const registry = TestBed.inject(ViewClientCommandRegistry)
    const pending = registry.execute('platform.data-source.edit', { dataSourceId: id }, context)
    allowed = false
    await expect(pending).resolves.toMatchObject({ status: 'cancelled' })
    expect(open).not.toHaveBeenCalled()
    host.destroy()
  })
})

it('closes an open configuration dialog when management permission is revoked', async () => {
  const closed = new Subject<boolean | undefined>(),
    permissions = new Subject<void>()
  const close = jest.fn(() => closed.next(undefined)),
    open = jest.fn(() => ({ closed, close }))
  let allowed = true
  TestBed.configureTestingModule({
    providers: [
      {
        provide: Store,
        useValue: { user$: EMPTY, activeScope$: EMPTY, userRolePermissions$: permissions, hasPermission: () => allowed }
      },
      { provide: Dialog, useValue: { open } }
    ]
  })
  const host = createEnvironmentInjector([], TestBed.inject(EnvironmentInjector))
  runInInjectionContext(host, injectDataSourceCreateCommand)
  const pending = TestBed.inject(ViewClientCommandRegistry).execute(
    'platform.data-source.edit',
    { dataSourceId: '28c84475-9074-45d2-8f0e-715381086722' },
    context
  )
  await Promise.resolve()
  await Promise.resolve()
  expect(open).toHaveBeenCalledTimes(1)
  allowed = false
  permissions.next()
  expect(close).toHaveBeenCalledTimes(1)
  await expect(pending).resolves.toMatchObject({ status: 'cancelled' })
  host.destroy()
})

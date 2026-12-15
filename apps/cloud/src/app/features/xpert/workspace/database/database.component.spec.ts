import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { TranslateModule } from '@ngx-translate/core'
import { XpertTableStatus } from '@xpert-ai/contracts'
import { of } from 'rxjs'
import { XpertAPIService } from '../../../../@core'
import { XpertWorkspaceHomeComponent } from '../home/home.component'
import { XpertWorkspaceDatabaseComponent } from './database.component'
import {
  COLUMN_DEFAULT_VALUE_NONE,
  applyColumnDefaultValueSelection,
  columnDefaultValueSelectValue
} from './database-default-value'

jest.mock('../home/home.component', () => ({ XpertWorkspaceHomeComponent: class {} }))
jest.mock('@cloud/app/@shared/common', () => ({ XpSelectComponent: class {} }))
jest.mock('../../../../@core', () => ({
  XpertAPIService: class {},
  XpertTableStatus: jest.requireActual('@xpert-ai/contracts').XpertTableStatus,
  injectTranslate: () => () => '',
  injectToastr: () => ({}),
  injectXpertTableAPI: () => mockTableAPI
}))

const mockTableAPI = {
  getAll: jest.fn(),
  getDatabases: () => of([{ id: 'a' }, { id: 'b' }])
}

describe('Workspace database filters', () => {
  it('clears only the source filter when access is revoked and does not restore it on regrant', async () => {
    const canViewDataSources = signal(true)
    const searchText = signal('orders')
    const items = [
      { name: 'Orders A', database: 'a', status: XpertTableStatus.ACTIVE },
      { name: 'Orders B', database: 'b', status: XpertTableStatus.ACTIVE },
      { name: 'Orders draft', database: 'b', status: XpertTableStatus.DRAFT },
      { name: 'Users', database: 'a', status: XpertTableStatus.ACTIVE }
    ]
    mockTableAPI.getAll.mockReturnValue(of({ items }))
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), XpertWorkspaceDatabaseComponent],
      providers: [
        { provide: XpertAPIService, useValue: {} },
        {
          provide: XpertWorkspaceHomeComponent,
          useValue: { workspace: signal({ id: 'workspace-1' }), canViewDataSources, searchText }
        }
      ]
    })
    TestBed.overrideComponent(XpertWorkspaceDatabaseComponent, { set: { template: '', imports: [] } })
    const fixture = TestBed.createComponent(XpertWorkspaceDatabaseComponent)
    const component = fixture.componentInstance
    fixture.detectChanges()
    await fixture.whenStable()
    component.status.set(XpertTableStatus.ACTIVE)
    component.dataSourceId.set('a')
    expect(component.tables()).toEqual([items[0]])

    canViewDataSources.set(false)
    fixture.detectChanges()
    expect(component.dataSourceId()).toBeNull()
    expect(component.tables()).toEqual(items.slice(0, 2))

    canViewDataSources.set(true)
    fixture.detectChanges()
    expect(component.dataSourceId()).toBeNull()
    expect(component.tables()).toEqual(items.slice(0, 2))
  })
})

describe('database column default value select adapter', () => {
  it('maps an empty default value to a selectable sentinel', () => {
    expect(columnDefaultValueSelectValue({ defaultValue: undefined })).toBe(COLUMN_DEFAULT_VALUE_NONE)
  })

  it('clears the column default value when the none option is selected', () => {
    const column = { defaultValue: 'CURRENT_TIMESTAMP' }

    applyColumnDefaultValueSelection(column, COLUMN_DEFAULT_VALUE_NONE)

    expect(column.defaultValue).toBeUndefined()
  })

  it('keeps supported database function default values unchanged', () => {
    const column = { defaultValue: undefined }

    applyColumnDefaultValueSelection(column, 'uuid_generate_v4()')

    expect(column.defaultValue).toBe('uuid_generate_v4()')
  })
})

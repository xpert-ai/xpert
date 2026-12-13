import { Component, signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { TranslateModule } from '@ngx-translate/core'
import { BehaviorSubject, of, Subject, throwError } from 'rxjs'
import { KnowledgebaseService, XpertConnectorService } from '../../../../@core'
import { XpertWorkspaceHomeComponent } from '../home/home.component'
import { injectCatalog } from './catalog'

jest.mock('../home/home.component', () => ({ XpertWorkspaceHomeComponent: class {} }))
jest.mock('../../../../@core', () => ({
  KnowledgebaseService: class {},
  XpertConnectorService: class {},
  injectSkillPackageAPI: () => ({ getAllByWorkspace: () => of({ items: [] }) }),
  injectPromptWorkflowAPI: () => ({ getAllByWorkspace: () => of({ items: [] }) }),
  injectXpertTableAPI: () => ({ getAll: () => of({ items: [] }) })
}))

@Component({
  standalone: true,
  template: '@for (row of catalog().rows;track row.id){<span>{{row.name}}</span>}'
})
class CatalogHost {
  readonly catalog = injectCatalog()
}

describe('Workspace overview catalog', () => {
  function setup() {
    const refresh = new BehaviorSubject<void>(undefined)
    const workspace = signal({ id: 'first', manage: false })
    const listBindings = jest.fn(() => of([]))
    const getAllByWorkspace = jest.fn(() =>
      of({
        items: [
          { id: 'existing', latest: true, name: 'Live' },
          { id: 'archived', latest: true, active: false },
          { id: 'old', latest: false }
        ]
      })
    )
    const knowledge = jest.fn(() => of({ items: [] }))
    TestBed.configureTestingModule({
      imports: [CatalogHost, TranslateModule.forRoot()],
      providers: [
        {
          provide: XpertWorkspaceHomeComponent,
          useValue: {
            workspace,
            refresh$: new BehaviorSubject<void>(undefined),
            workspaceService: { canManage: () => workspace().manage },
            xpertService: { getAllByWorkspace, onRefresh: () => refresh },
            toolsetService: { getAllByWorkspace: () => of({ items: [] }), getProviders: () => of([]) }
          }
        },
        { provide: KnowledgebaseService, useValue: { getAllByWorkspace: knowledge } },
        { provide: XpertConnectorService, useValue: { listBindings } }
      ]
    })
    const fixture = TestBed.createComponent(CatalogHost)
    const catalog = fixture.componentInstance.catalog
    fixture.detectChanges()
    TestBed.flushEffects()
    return { fixture, catalog, refresh, getAllByWorkspace, workspace, listBindings, knowledge }
  }
  it('refreshes the live catalog after an assistant installation and excludes archived and old versions', () => {
    const { catalog, refresh, getAllByWorkspace, fixture } = setup()
    expect(getAllByWorkspace).toHaveBeenCalledTimes(1)
    expect(catalog().rows.map((row) => row.id)).toEqual(['existing'])
    getAllByWorkspace.mockReturnValue(of({ items: [{ id: 'installed', name: 'New', latest: true }] }))
    refresh.next()
    expect(getAllByWorkspace).toHaveBeenCalledTimes(2)
    expect(catalog().rows.map((row) => row.id)).toEqual(['installed'])
    fixture.detectChanges()
    expect(fixture.nativeElement.textContent).toContain('New')
    fixture.destroy()
    expect(refresh.observed).toBe(false)
  })
  it('cancels stale results and requests connector bindings only for a managed workspace', () => {
    const { catalog, refresh, getAllByWorkspace, workspace, listBindings } = setup()
    expect(listBindings).not.toHaveBeenCalled()
    const pending = new Subject<{ items: [] }>()
    getAllByWorkspace.mockReturnValueOnce(pending)
    refresh.next()
    expect(pending.observed).toBe(true)
    workspace.set({ id: 'second', manage: true })
    TestBed.flushEffects()
    expect(pending.observed).toBe(false)
    expect(listBindings).toHaveBeenCalledWith('workspace', 'second')
    expect(catalog().id).toBe('second')
  })
  it('keeps accessible resources on a partial failure and recovers on refresh', () => {
    const { catalog, knowledge, refresh } = setup()
    knowledge.mockReturnValueOnce(throwError(() => new Error('Denied')))
    refresh.next()
    expect(catalog().failed).toBe(true)
    expect(catalog().rows[0].id).toBe('existing')
    refresh.next()
    expect(catalog().failed).toBe(false)
  })
})

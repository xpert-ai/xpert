import { Dialog } from '@angular/cdk/dialog'
import { Component, Input, NO_ERRORS_SCHEMA, signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { FormsModule } from '@angular/forms'
import { By } from '@angular/platform-browser'
import { provideRouter, RouterModule } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { ITag, IXpert, XpertTypeEnum } from '@xpert-ai/contracts'
import { NGXLogger } from 'ngx-logger'
import { BehaviorSubject, EMPTY, Observable, of, Subject, tap, throwError } from 'rxjs'

const mockConfirm = jest.fn(() => of(true))

jest.mock('../../../../@core', () => ({
  XpertAPIService: class {},
  XpertWorkspaceService: class {},
  ToastrService: class {},
  XpertTypeEnum: jest.requireActual('@xpert-ai/contracts').XpertTypeEnum,
  OrderTypeEnum: jest.requireActual('@xpert-ai/contracts').OrderTypeEnum,
  routeAnimations: [],
  getErrorMessage: (error: unknown) => String(error)
}))
jest.mock('../../../../app.service', () => ({ AppService: class {} }))
jest.mock('../home/home.component', () => ({ XpertWorkspaceHomeComponent: class {} }))
jest.mock('../../xpert/index', () => ({ XpertNewBlankComponent: class {} }))
jest.mock('apps/cloud/src/app/@shared/xpert', () => ({
  XpertBasicDialogComponent: class {},
  XpertCardComponent: class {}
}))
jest.mock('../api-tools/tools.component', () => ({ XpertWorkspaceApiToolsComponent: class {} }))
jest.mock('../builtin-tools/tools.component', () => ({ XpertWorkspaceBuiltinToolsComponent: class {} }))
jest.mock('../knowledges/knowledges.component', () => ({ XpertWorkspaceKnowledgesComponent: class {} }))
jest.mock('../mcp-tools/tools.component', () => ({ XpertWorkspaceMCPToolsComponent: class {} }))
jest.mock('@xpert-ai/headless-ui', () => ({
  ZardIconComponent: jest.requireActual('../../../../../../../../packages/ui/src/lib/components/icon/icon.component')
    .ZardIconComponent,
  myRxResource: jest.requireActual('../../../../../../../../packages/ui/src/lib/ui/compat/core/signal/resource')
    .myRxResource,
  injectConfirmUnique: () => jest.fn(),
  injectConfirm: () => mockConfirm,
  ZardButtonComponent: jest.requireActual(
    '../../../../../../../../packages/ui/src/lib/components/button/button.component'
  ).ZardButtonComponent,
  ZardSegmentedComponent: jest.requireActual(
    '../../../../../../../../packages/ui/src/lib/components/segmented/segmented.component'
  ).ZardSegmentedComponent,
  XpI18nPipe: class {},
  XpCommonModule: class {},
  XpDynamicGridDirective: class {},
  DisplayBehaviour: {},
  routeAnimations: []
}))

import { ToastrService, XpertAPIService, XpertWorkspaceService } from '../../../../@core'
import { AppService } from '../../../../app.service'
import { XpertWorkspaceAllComponent } from '../all/all.component'
import { XpertWorkspaceHomeComponent } from '../home/home.component'
import { XpertWorkspaceXpertsComponent } from './xperts.component'
import { ZardButtonComponent, ZardSegmentedComponent } from '@xpert-ai/headless-ui'

@Component({ standalone: true, selector: 'xpert-card', template: '{{ xpert.title }}' })
class AssistantCardStub {
  @Input() xpert: IXpert
  @Input() highlight: string
}

const engineering: ITag = { name: 'engineering' }
function assistant(id: string, overrides: Partial<IXpert> = {}): IXpert {
  return {
    id,
    name: id,
    title: id,
    workspaceId: 'workspace-1',
    type: XpertTypeEnum.Agent,
    latest: true,
    tags: [],
    ...overrides
  }
}

describe('Workspace assistant refresh', () => {
  async function setup(view: 'all' | 'xperts' = 'xperts') {
    // Match the service's replayed initial value, not just subsequent refresh events.
    const refresh = new BehaviorSubject<void>(undefined)
    const workspace = signal({ id: 'workspace-1' })
    const tags = signal<ITag[]>([])
    const searchText = signal('')
    const canWriteWorkspace = signal(false)
    const restoreArchived = jest.fn(() => of({ restored: true }).pipe(tap(() => refresh.next())))
    const toastr = { success: jest.fn(), error: jest.fn() }
    mockConfirm.mockReset().mockReturnValue(of(true))
    const getAllByWorkspace = jest.fn<Observable<{ items: IXpert[] }>, [string, unknown]>(() =>
      of({ items: [assistant('existing')] })
    )
    TestBed.overrideComponent(XpertWorkspaceXpertsComponent, {
      set: {
        imports: [
          FormsModule,
          RouterModule,
          TranslateModule,
          AssistantCardStub,
          ZardButtonComponent,
          ZardSegmentedComponent
        ],
        schemas: [NO_ERRORS_SCHEMA]
      }
    })
    TestBed.overrideComponent(XpertWorkspaceAllComponent, {
      set: { imports: [RouterModule, TranslateModule, XpertWorkspaceXpertsComponent], schemas: [NO_ERRORS_SCHEMA] }
    })
    await TestBed.configureTestingModule({
      imports: [XpertWorkspaceAllComponent, XpertWorkspaceXpertsComponent, TranslateModule.forRoot()],
      providers: [
        provideRouter([]),
        { provide: AppService, useValue: { isMobile: signal(false), lang: signal('en') } },
        { provide: Dialog, useValue: {} },
        { provide: NGXLogger, useValue: {} },
        { provide: ToastrService, useValue: toastr },
        { provide: XpertWorkspaceService, useValue: {} },
        {
          provide: XpertAPIService,
          useValue: { getAllByWorkspace, restoreArchived, onRefresh: () => refresh.asObservable() }
        },
        {
          provide: XpertWorkspaceHomeComponent,
          useValue: {
            workspace,
            canWriteWorkspace,
            type: signal(view === 'all' ? null : XpertTypeEnum.Agent),
            tags,
            toolTags: signal([]),
            searchText
          }
        }
      ]
    }).compileComponents()
    const fixture =
      view === 'all'
        ? TestBed.createComponent(XpertWorkspaceAllComponent)
        : TestBed.createComponent(XpertWorkspaceXpertsComponent)
    async function settle() {
      fixture.detectChanges()
      await fixture.whenStable()
      fixture.detectChanges()
    }
    const cards = () =>
      fixture.debugElement
        .queryAll(By.directive(AssistantCardStub))
        .map((element) => element.nativeElement.textContent.trim())
    await settle()
    const component: XpertWorkspaceXpertsComponent =
      view === 'all'
        ? fixture.debugElement.query(By.directive(XpertWorkspaceXpertsComponent)).componentInstance
        : (fixture.componentInstance as XpertWorkspaceXpertsComponent)
    return {
      fixture,
      component,
      refresh,
      workspace,
      tags,
      searchText,
      getAllByWorkspace,
      settle,
      cards,
      canWriteWorkspace,
      restoreArchived,
      toastr
    }
  }

  it.each(['all', 'xperts'] as const)(
    'refreshes the rendered %s view without closing a dialog or navigating',
    async (view) => {
      const { refresh, getAllByWorkspace, settle, cards } = await setup(view)
      expect(getAllByWorkspace).toHaveBeenCalledTimes(1)
      expect(cards()).toEqual(['existing'])
      getAllByWorkspace.mockReturnValue(of({ items: [assistant('installed'), assistant('existing')] }))
      refresh.next()
      await settle()
      expect(getAllByWorkspace).toHaveBeenCalledTimes(2)
      expect(cards()).toEqual(['installed', 'existing'])

      refresh.next()
      await settle()
      expect(getAllByWorkspace).toHaveBeenCalledTimes(3)
      expect(cards()).toEqual(['installed', 'existing'])
    }
  )

  it('preserves the workspace, search and tags while applying them to refreshed results', async () => {
    const { refresh, workspace, tags, searchText, getAllByWorkspace, settle, cards } = await setup()
    tags.set([engineering])
    searchText.set('TECHNICAL')
    getAllByWorkspace.mockReturnValue(
      of({
        items: [
          assistant('matching', { title: 'Technical assistant', tags: [engineering] }),
          assistant('wrong-tag', { title: 'Technical assistant' }),
          assistant('wrong-title', { title: 'Sales assistant', tags: [engineering] }),
          assistant('old-version', { title: 'Technical assistant', tags: [engineering], latest: false })
        ]
      })
    )
    refresh.next()
    await settle()
    expect(cards()).toEqual(['Technical assistant'])
    expect(workspace()).toEqual({ id: 'workspace-1' })
    expect(tags()).toEqual([engineering])
    expect(searchText()).toBe('TECHNICAL')
    expect(getAllByWorkspace).toHaveBeenLastCalledWith(
      'workspace-1',
      expect.objectContaining({
        where: { type: XpertTypeEnum.Agent, latest: true }
      })
    )
  })

  it('cancels an old workspace request and refreshes only the currently selected workspace', async () => {
    const { refresh, workspace, getAllByWorkspace, settle, cards } = await setup()
    const pending = new Subject<{ items: IXpert[] }>()
    getAllByWorkspace.mockReturnValueOnce(pending)
    refresh.next()
    await settle()
    expect(pending.observed).toBe(true)
    getAllByWorkspace.mockReturnValue(of({ items: [assistant('second-workspace')] }))
    workspace.set({ id: 'workspace-2' })
    await settle()
    expect(pending.observed).toBe(false)
    pending.next({ items: [assistant('stale')] })
    refresh.next()
    await settle()
    expect(getAllByWorkspace).toHaveBeenLastCalledWith('workspace-2', expect.anything())
    expect(cards()).toEqual(['second-workspace'])
  })

  it('unsubscribes from refresh notifications when the view is destroyed', async () => {
    const { fixture, refresh, getAllByWorkspace } = await setup()
    expect(refresh.observed).toBe(true)
    fixture.destroy()
    expect(refresh.observed).toBe(false)
    refresh.next()
    expect(getAllByWorkspace).toHaveBeenCalledTimes(1)
  })

  it('separates archived experts from current experts while retaining search and tags', async () => {
    const ui = await setup()
    ui.getAllByWorkspace.mockReturnValue(
      of({
        items: [
          assistant('enabled', { active: true }),
          assistant('legacy'),
          assistant('archived', { active: false, tags: [engineering] })
        ]
      })
    )
    ui.refresh.next()
    await ui.settle()
    expect(ui.cards()).toEqual(['enabled', 'legacy'])
    expect(ui.component.archivedCount()).toBe(1)
    const archivedTab = [...ui.fixture.nativeElement.querySelectorAll('[role="tab"]')].find((element: HTMLElement) =>
      element.textContent.includes('ArchiveManagement.Archived')
    )
    archivedTab.click()
    await ui.settle()
    expect(ui.cards()).toEqual(['archived'])
    expect(ui.fixture.nativeElement.querySelector('[data-testid="archived-assistant"] button')).toBeNull()
    ui.tags.set([engineering])
    ui.searchText.set('ARCHIVED')
    await ui.settle()
    expect(ui.cards()).toEqual(['archived'])
    ui.searchText.set('missing')
    await ui.settle()
    expect(ui.cards()).toEqual([])
    expect(ui.fixture.nativeElement.textContent).toContain('ArchiveManagement.Empty')
  })

  it('restores once, refreshes the archived list and moves the expert back to the current list', async () => {
    const ui = await setup()
    const archived = assistant('archived', { active: false })
    ui.canWriteWorkspace.set(true)
    ui.getAllByWorkspace.mockReturnValue(of({ items: [archived] }))
    ui.refresh.next()
    ui.component.showArchived.set(true)
    await ui.settle()
    const pending = new Subject<{ restored: boolean }>()
    ui.restoreArchived.mockReturnValue(pending.pipe(tap(() => ui.refresh.next())))
    const operation = ui.component.restoreXpert(archived)
    await Promise.resolve()
    await ui.settle()
    await ui.component.restoreXpert(archived)
    expect(ui.restoreArchived).toHaveBeenCalledTimes(1)
    expect(ui.fixture.nativeElement.querySelector('[data-testid="archived-assistant"] button').disabled).toBe(true)
    ui.getAllByWorkspace.mockReturnValue(of({ items: [{ ...archived, active: true }] }))
    pending.next({ restored: true })
    pending.complete()
    await operation
    await ui.settle()
    expect(ui.cards()).toEqual([])
    expect(ui.toastr.success).toHaveBeenCalled()
    ui.component.showArchived.set(false)
    await ui.settle()
    expect(ui.cards()).toEqual(['archived'])
  })

  it('keeps the archive entry and original error when restoration fails', async () => {
    const ui = await setup()
    const archived = assistant('archived', { active: false })
    ui.canWriteWorkspace.set(true)
    ui.getAllByWorkspace.mockReturnValue(of({ items: [archived] }))
    ui.refresh.next()
    ui.component.showArchived.set(true)
    ui.restoreArchived.mockReturnValue(throwError(() => new Error('trigger unavailable')))
    await ui.settle()
    await ui.component.restoreXpert(archived)
    expect(ui.cards()).toEqual(['archived'])
    expect(ui.toastr.error).toHaveBeenCalledWith('Error: trigger unavailable')
    expect(ui.component.restoringId()).toBeNull()
  })

  it('does not restore after cancellation, lost edit access or switching workspace during confirmation', async () => {
    const ui = await setup()
    const archived = assistant('archived', { active: false })
    await ui.component.restoreXpert(archived)
    expect(mockConfirm).not.toHaveBeenCalled()
    ui.canWriteWorkspace.set(true)
    mockConfirm.mockReturnValueOnce(EMPTY)
    await ui.component.restoreXpert(archived)
    const decision = new Subject<boolean>()
    mockConfirm.mockReturnValueOnce(decision)
    const operation = ui.component.restoreXpert(archived)
    ui.workspace.set({ id: 'workspace-2' })
    decision.next(true)
    await operation
    expect(ui.restoreArchived).not.toHaveBeenCalled()
  })
})

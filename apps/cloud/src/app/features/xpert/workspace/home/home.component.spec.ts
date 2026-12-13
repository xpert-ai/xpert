import { PermissionsEnum } from '@xpert-ai/contracts'
jest.mock('@xterm/xterm', () => ({ Terminal: class {} }))
jest.mock('mermaid', () => ({ __esModule: true, default: { initialize: jest.fn(), render: jest.fn() } }))
jest.mock('@milkdown/crepe', () => ({
  Crepe: class {
    static Feature = {}
  }
}))
import { provideHttpClient } from '@angular/common/http'
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing'
import { Dialog, DialogModule } from '@angular/cdk/dialog'
import { OverlayContainer } from '@angular/cdk/overlay'
import { NoopAnimationsModule } from '@angular/platform-browser/animations'
import { KnowledgebaseService } from '../../../../@core/services/knowledgebase.service'
import { Store as ActualStore } from '../../../../@core/state/store.service'
import { XpertNewKnowledgeComponent } from '../../knowledge/new/new.component'
import { Component, EventEmitter, Input, Output, signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { Location } from '@angular/common'
import { provideLocationMocks } from '@angular/common/testing'
import { NavigationEnd, provideRouter, Router } from '@angular/router'
import { RouterTestingHarness } from '@angular/router/testing'
import { BehaviorSubject, filter, firstValueFrom, of } from 'rxjs'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { NGXLogger } from 'ngx-logger'
import { AppService } from 'apps/cloud/src/app/app.service'
import { Store } from '@cloud/app/@core/state'
import { TagFilterComponent } from 'apps/cloud/src/app/@shared/tag'
import {
  TagService,
  ToastrService,
  OrderTypeEnum,
  XpertAPIService,
  XpertToolsetCategoryEnum,
  XpertTypeEnum,
  XpertToolsetService,
  XpertWorkspaceService
} from '../../../../@core'
import { XpertWorkspaceHomeComponent } from './home.component'
import { categories, library, overview } from '../workspace-labels'
import { CloudSidebarPanelLinksComponent } from '../../../sidebar/cloud-sidebar-panel-links.component'

const selectedWorkspace = signal<{ id: string } | null>({ id: 'workspace-1' })

jest.mock('echarts/core', () => ({
  registerTheme: jest.fn()
}))

jest.mock('@cloud/app/@core/state', () => ({
  ...jest.requireActual('@cloud/app/@core/state'),
  Store: class Store {},
  injectWorkspace: () => selectedWorkspace
}))

// Dialog contents are unrelated to workspace navigation.
jest.mock('../settings/settings.component', () => ({
  XpertWorkspaceSettingsComponent: class {}
}))
jest.mock('../connectors/custom-connectors-dialog.component', () => ({
  CustomConnectorsDialogComponent: class {}
}))

jest.mock('../welcome/welcome.component', () => {
  const { Component } = require('@angular/core')
  class XpertWorkspaceWelcomeComponent {}
  Component({
    standalone: true,
    selector: 'xpert-workspace-welcome',
    template: ''
  })(XpertWorkspaceWelcomeComponent)

  return { XpertWorkspaceWelcomeComponent }
})

@Component({
  standalone: true,
  selector: 'tag-filter',
  template: ''
})
class MockTagFilterComponent {
  @Input() allTags: unknown[] | null = null
  @Input() tags: unknown[] | null = null
  @Output() readonly tagsChange = new EventEmitter<unknown[]>()
}

@Component({ standalone: true, template: 'Workspace section' })
class WorkspaceSectionStubComponent {}

const sections = [
  '',
  'xperts',
  'builtin',
  'mcp',
  'custom',
  'connectors',
  'knowledges',
  'files',
  'database',
  'skills',
  'prompt-workflows'
]
const workspaceUrl = '/xpert/w/workspace-1'

describe('XpertWorkspaceHomeComponent', () => {
  afterEach(() => {
    TestBed.resetTestingModule()
    jest.clearAllMocks()
    selectedWorkspace.set({ id: 'workspace-1' })
  })

  async function setup(realTags = false) {
    const dataAccess = new BehaviorSubject<{ permission: PermissionsEnum; enabled: boolean }[]>([])
    const scope = new BehaviorSubject({ tenantId: 'tenant', organizationId: 'org-one' })
    const setWorkspace = jest.fn()
    const success = jest.fn()
    const workspaceService = {
      getAllMy: jest.fn(() =>
        of({
          items: [{ id: 'workspace-1', name: 'Workspace 1', ownerId: 'user-1' }]
        })
      ),
      getMyDefault: jest.fn(() => of(null)),
      setMyDefault: jest.fn(() => of({ id: 'workspace-1', name: 'Workspace 1' })),
      isTenantShared: jest.fn(() => false),
      canWrite: jest.fn(() => true),
      canManage: jest.fn(() => true),
      refresh: jest.fn()
    }

    TestBed.overrideComponent(XpertWorkspaceHomeComponent, {
      remove: {
        imports: [TagFilterComponent]
      },
      add: {
        imports: [MockTagFilterComponent]
      }
    })

    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), XpertWorkspaceHomeComponent, DialogModule, NoopAnimationsModule],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ActualStore, useExisting: Store },
        { provide: KnowledgebaseService, useValue: { getVectorStores: () => of({ default: 'pgvector', stores: [] }) } },
        provideLocationMocks(),
        provideRouter([
          {
            path: 'xpert/w/:id',
            component: XpertWorkspaceHomeComponent,
            children: sections.map((path) => ({ path, component: WorkspaceSectionStubComponent }))
          }
        ]),
        {
          provide: Store,
          useValue: {
            user$: of({ id: 'user-1' }),
            userRolePermissions$: dataAccess,
            selectActiveScope: () => scope,
            selectOrganizationId: () => of('org-one'),
            setWorkspace
          }
        },
        {
          provide: AppService,
          useValue: {
            isMobile: signal(false),
            lang: signal('en')
          }
        },
        {
          provide: Dialog,
          useValue: {
            open: jest.fn(() => ({
              closed: of(null)
            }))
          }
        },
        {
          provide: NGXLogger,
          useValue: {
            error: jest.fn(),
            warn: jest.fn(),
            log: jest.fn()
          }
        },
        {
          provide: ToastrService,
          useValue: {
            success,
            error: jest.fn()
          }
        },
        TranslateService,
        {
          provide: XpertWorkspaceService,
          useValue: workspaceService
        },
        {
          provide: XpertAPIService,
          useValue: {}
        },
        {
          provide: XpertToolsetService,
          useValue: {
            getAllTags: jest.fn(() => of([{ id: 'tool-tag', name: 'Tool' }]))
          }
        },
        {
          provide: TagService,
          useValue: {
            getCatalogState: () => of({ tags: [], loading: false, error: null }),
            getAllByCategory: jest.fn((category: string) =>
              of(
                category === 'prompt_workflow'
                  ? [{ id: 'prompt-tag', name: 'Prompt' }]
                  : [{ id: 'expert-tag', name: 'Expert' }]
              )
            )
          }
        }
      ]
    })
    if (realTags) {
      TestBed.overrideProvider(TagService, { useClass: TagService })
      TestBed.overrideProvider(Dialog, { useClass: Dialog })
    }
    await TestBed.compileComponents()

    return { setWorkspace, success, workspaceService, scope, dataAccess }
  }

  it('opens a newly created workspace once the refreshed authoring list includes it', async () => {
    const { workspaceService } = await setup()
    const first = { id: 'workspace-1', name: 'Workspace 1', ownerId: 'user-1' }
    const created = { ...first, id: 'workspace-2', name: 'Workspace 2' }
    const list = new BehaviorSubject({ items: [first] })
    workspaceService.getAllMy.mockReturnValue(list)
    const harness = await RouterTestingHarness.create()
    const component = await harness.navigateByUrl(workspaceUrl, XpertWorkspaceHomeComponent)
    Object.defineProperty(component, 'confirmUnique', { value: () => of(created) })
    const navigate = jest.spyOn(component, 'selectWorkspace')
    component.newWorkspace()
    expect(workspaceService.refresh).toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
    list.next({ items: [first, created] })
    await settle(harness)
    expect(navigate).toHaveBeenCalledWith(created)
    expect(component.workspace()?.id).toBe(created.id)
  })

  it('keeps database source permissions separate from workspace authoring and follows role changes', async () => {
    const { dataAccess } = await setup()
    const harness = await RouterTestingHarness.create()
    const component = await harness.navigateByUrl(workspaceUrl, XpertWorkspaceHomeComponent)
    expect(component.canWriteWorkspace()).toBe(true)
    expect(component.canViewDataSources()).toBe(false)
    dataAccess.next([{ permission: PermissionsEnum.DATA_SOURCE_VIEW, enabled: true }])
    expect(component.canViewDataSources()).toBe(true)
    dataAccess.next([{ permission: PermissionsEnum.DATA_SOURCE_VIEW, enabled: false }])
    expect(component.canViewDataSources()).toBe(false)
  })

  it('renders the first knowledgebase dialog after tag denial and recovers through the retry button', async () => {
    const { scope } = await setup(true)
    const harness = await RouterTestingHarness.create()
    const component = await harness.navigateByUrl(workspaceUrl, XpertWorkspaceHomeComponent)
    const http = TestBed.inject(HttpTestingController)
    http.expectOne('/api/tags').flush({ message: 'Denied' }, { status: 403, statusText: 'Forbidden' })
    await settle(harness)
    expect(component.allTags().map((tag) => tag.name)).toEqual(['Tool'])
    const status: HTMLElement = harness.routeNativeElement.querySelector('xp-tag-catalog-status')
    expect(status.textContent).toContain('XP.TagDirectory.LoadFailed')

    const dialog = TestBed.inject(Dialog).open(XpertNewKnowledgeComponent, {
      data: { workspaceId: 'workspace-1' }
    })
    await settle(harness)
    const overlay = TestBed.inject(OverlayContainer).getContainerElement()
    expect(overlay.querySelector('xp-new-knowledge input')).not.toBeNull()
    expect(overlay.querySelector('xp-new-knowledge h2').textContent).toContain('CreateTitle')
    dialog.close()

    status.querySelector('button').click()
    http.expectOne('/api/tags').flush({ items: [{ id: 'recovered', name: 'Recovered', category: 'xpert' }] })
    await settle(harness)
    expect(component.allTags().map((tag) => tag.name)).toEqual(['Recovered', 'Tool'])
    expect(status.querySelector('button')).toBeNull()

    selectedWorkspace.set({ id: 'workspace-2' })
    scope.next({ tenantId: 'tenant', organizationId: 'org-two' })
    expect(component.xpertTags()).toEqual([])
    http
      .expectOne('/api/tags')
      .flush({ items: [{ id: 'prompt-two', name: 'Prompt Two', targets: ['prompt_workflow'] }] })
    await harness.navigateByUrl('/xpert/w/workspace-2/prompt-workflows', XpertWorkspaceHomeComponent)
    await settle(harness)
    expect(component.allTags().map((tag) => tag.name)).toEqual(['Prompt Two'])
    http.verify()
  })

  async function settle(harness: RouterTestingHarness) {
    harness.detectChanges()
    await harness.fixture.whenStable()
    harness.detectChanges()
  }

  function expectActiveSection(harness: RouterTestingHarness, section: string) {
    const root = harness.routeNativeElement!
    expect(root.querySelector('aside nav')).toBeNull()
    const current = root.querySelectorAll('header [aria-current="page"]')
    expect(current).toHaveLength(1)
    const entry = [library, ...categories].find((item) => item.path === section) ?? overview
    expect(current[0].textContent.trim()).toBe(entry.label.en_US)
  }

  it.each(sections)('highlights only the current section on direct entry to "%s"', async (section) => {
    await setup()
    const harness = await RouterTestingHarness.create()
    const component = await harness.navigateByUrl(
      `${workspaceUrl}${section ? `/${section}` : ''}?source=bookmark#content`,
      XpertWorkspaceHomeComponent
    )
    await settle(harness)

    expectActiveSection(harness, section)
    if (section === 'files' || section === 'skills') {
      expect(harness.routeNativeElement!.querySelector('header z-search-input')).toBeNull()
    }
    expect(component.isAll()).toBe(section === '')
    expect(component.isXperts()).toBe(section === '' || section === 'xperts')
    if (section === 'xperts') {
      expect(component.type()).toBe(XpertTypeEnum.Agent)
      expect(component.allTags().map((tag) => tag.name)).toEqual(['Expert'])
    } else if (section === 'builtin' || section === 'custom' || section === 'mcp') {
      const categories = {
        builtin: XpertToolsetCategoryEnum.BUILTIN,
        custom: XpertToolsetCategoryEnum.API,
        mcp: XpertToolsetCategoryEnum.MCP
      }
      expect(component.type()).toBe(categories[section])
      expect(component.allTags().map((tag) => tag.name)).toEqual(section === 'mcp' ? [] : ['Tool'])
    } else if (section === 'prompt-workflows') {
      expect(component.type()).toBe('prompt_workflow')
      expect(component.allTags().map((tag) => tag.name)).toEqual(['Prompt'])
    } else {
      expect(component.type()).toBeNull()
      expect(component.allTags().map((tag) => tag.name)).toEqual(section === '' ? ['Expert', 'Tool'] : [])
    }
  })

  it('updates the breadcrumb and filters when navigating between sections', async () => {
    await setup()
    const harness = await RouterTestingHarness.create()
    const component = await harness.navigateByUrl(`${workspaceUrl}/xperts`, XpertWorkspaceHomeComponent)
    await settle(harness)

    for (const section of ['database', 'skills', 'prompt-workflows', 'builtin', '']) {
      const url = section ? `${workspaceUrl}/${section}` : workspaceUrl
      await harness.navigateByUrl(url)
      await settle(harness)
      expect(TestBed.inject(Router).url).toBe(url)
      expectActiveSection(harness, section)
      expect(component.isAll()).toBe(section === '')
      expect(component.type()).toBe(
        section === 'builtin'
          ? XpertToolsetCategoryEnum.BUILTIN
          : section === 'prompt-workflows'
            ? 'prompt_workflow'
            : null
      )
    }
  })

  it('restores the highlight and filters on browser back and forward', async () => {
    await setup()
    const harness = await RouterTestingHarness.create()
    const component = await harness.navigateByUrl(`${workspaceUrl}/xperts`, XpertWorkspaceHomeComponent)
    await harness.navigateByUrl(`${workspaceUrl}/database`)
    const router = TestBed.inject(Router)
    const location = TestBed.inject(Location)
    router.setUpLocationChangeListener()

    const back = firstValueFrom(router.events.pipe(filter((event) => event instanceof NavigationEnd)))
    location.back()
    await back
    await settle(harness)
    expectActiveSection(harness, 'xperts')
    expect(component.type()).toBe(XpertTypeEnum.Agent)

    const forward = firstValueFrom(router.events.pipe(filter((event) => event instanceof NavigationEnd)))
    location.forward()
    await forward
    await settle(harness)
    expectActiveSection(harness, 'database')
    expect(component.type()).toBeNull()
    expect(component.isAll()).toBe(false)
  })

  it('keeps the single sidebar and breadcrumb synchronized on navigation and return to overview', async () => {
    await setup()
    const harness = await RouterTestingHarness.create()
    await harness.navigateByUrl(`${workspaceUrl}/xperts`, XpertWorkspaceHomeComponent)
    const panel = TestBed.createComponent(CloudSidebarPanelLinksComponent)
    panel.componentRef.setInput(
      'items',
      sections.map((section) => ({
        id: section || 'all',
        label: section || 'All',
        translationKey: section || 'All',
        path: `${workspaceUrl}${section ? '/' + section : ''}`
      }))
    )
    panel.detectChanges()
    panel.nativeElement.querySelector(`a[href="${workspaceUrl}/skills"]`).click()
    await settle(harness)
    panel.detectChanges()
    expectActiveSection(harness, 'skills')
    expect(panel.nativeElement.querySelector('[aria-current="page"]').getAttribute('href')).toBe(
      `${workspaceUrl}/skills`
    )
    harness.routeNativeElement!.querySelector<HTMLAnchorElement>(`header a[href="${workspaceUrl}"]`)!.click()
    await settle(harness)
    panel.detectChanges()
    expectActiveSection(harness, '')
    expect(panel.nativeElement.querySelector('[aria-current="page"]').getAttribute('href')).toBe(workspaceUrl)
    panel.destroy()
  })

  it('sets the default workspace without switching the selected workspace', async () => {
    const { setWorkspace, success, workspaceService } = await setup()
    const fixture = TestBed.createComponent(XpertWorkspaceHomeComponent)
    fixture.detectChanges()
    await fixture.whenStable()

    const stopPropagation = jest.fn()
    await fixture.componentInstance.setDefaultWorkspace({ stopPropagation } as unknown as Event, {
      id: 'workspace-1',
      name: 'Workspace 1',
      ownerId: 'user-1'
    })

    expect(stopPropagation).toHaveBeenCalled()
    expect(workspaceService.getAllMy).toHaveBeenCalledWith(
      { order: { updatedAt: OrderTypeEnum.DESC } },
      { purpose: 'authoring' }
    )
    expect(workspaceService.getMyDefault).toHaveBeenCalledWith({ purpose: 'authoring' })
    expect(fixture.componentInstance.defaultWorkspaceId()).toBe('workspace-1')
    expect(setWorkspace).not.toHaveBeenCalled()
    expect(success).toHaveBeenCalled()
  })
})

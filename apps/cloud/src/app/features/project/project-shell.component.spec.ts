import { Dialog } from '@angular/cdk/dialog'
import { BreakpointObserver } from '@angular/cdk/layout'
import { Component, ErrorHandler, signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { provideRouter, Router, RouterOutlet } from '@angular/router'
import { RouterTestingHarness } from '@angular/router/testing'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { firstValueFrom, of } from 'rxjs'
import { Store } from '@cloud/app/@core/state'
import { XpertProjectApiService } from './project-api.service'
import { PROJECT_LIST_LINK } from './project-navigation'
import { PublicProjectSessionService } from '@cloud/app/@core/services/public-project-session.service'
import { XpertProjectConnectorsDialogComponent } from './project-connectors-dialog.component'
import { XpertProjectShellComponent } from './project-shell.component'
import { XpertProjectFacade } from './project.facade'
import { routes } from './routes'

@Component({ standalone: true, template: '' })
class ProjectPageStubComponent {}

it('keeps the localized project type in both the standalone and hosted header', async () => {
  const listLink = signal<string | null>(null)
  const base = { id: 'example', name: 'Review queue' }
  const project = signal<{
    id: string
    name: string
    projectTypeKey?: string
    projectTypeSnapshot?: { title: { en_US: string; zh_Hans: string } }
  }>({
    ...base,
    projectTypeKey: 'review',
    projectTypeSnapshot: { title: { en_US: 'Code review', zh_Hans: '代码审查项目' } }
  })
  TestBed.configureTestingModule({
    imports: [TranslateModule.forRoot(), XpertProjectShellComponent],
    providers: [
      provideRouter([]),
      { provide: Store, useValue: { user$: of(null), selectedOrganization$: of(null) } },
      { provide: PROJECT_LIST_LINK, useValue: listLink },
      { provide: XpertProjectApiService, useValue: {} },
      {
        provide: XpertProjectFacade,
        useValue: {
          project,
          releaseProject: jest.fn(),
          projectLoading: signal(false),
          projectError: signal(null),
          projectAccess: signal({ capabilities: { canRead: true } })
        }
      }
    ]
  })
  const translate = TestBed.inject(TranslateService)
  await firstValueFrom(translate.use('zh-Hans'))
  const fixture = TestBed.createComponent(XpertProjectShellComponent)
  fixture.detectChanges()
  const header: HTMLElement = fixture.nativeElement.querySelector('header')
  const typeTitle = () => header.querySelector('h1')!.previousElementSibling?.textContent?.trim()
  const connectors = () => header.querySelector('[aria-label="XP.XProject.ProjectConnectors"]')
  expect(connectors()).toBeNull()
  expect(typeTitle()).toBe('')
  fixture.componentInstance.id.set(base.id)
  fixture.detectChanges()
  expect(connectors()).not.toBeNull()
  expect(typeTitle()).toBe('代码审查项目')
  expect(header.querySelector('h1')?.textContent?.trim()).toBe(base.name)
  const firstIcon = () => header.querySelector('z-icon')!
  expect(firstIcon().getAttribute('zType')).toBe('huge-folder')
  expect(firstIcon().closest('a, button, [tabindex]')).toBeNull()
  expect(header.querySelector('[aria-label="XP.XProject.BackToProjects"]')).toBeNull()
  expect(header.querySelectorAll('nav a')).toHaveLength(5)
  expect(header.querySelector('nav a[href$="/library"]')).not.toBeNull()
  expect(header.querySelector('nav a[href$="/files"]')).toBeNull()
  expect(fixture.componentInstance.canOpen('library')).toBe(true)

  listLink.set('/project')
  await firstValueFrom(translate.use('en'))
  fixture.detectChanges()
  expect(typeTitle()).toBe('Code review')
  expect(firstIcon().closest('a')?.getAttribute('href')).toBe('/project')
  expect(header.querySelector('[aria-label="XP.XProject.BackToProjects"]')).not.toBeNull()
  project.set({ ...base, projectTypeKey: 'review' })
  fixture.detectChanges()
  expect(typeTitle()).toBe('review')
  project.set(base)
  fixture.detectChanges()
  expect(typeTitle()).toBe('XP.XProject.Unclassified')
})

it('uses scoped project links without loading member resources or exposing project chat', async () => {
  const loadProject = jest.fn()
  const dialogOpen = jest.fn()
  TestBed.configureTestingModule({
    imports: [TranslateModule.forRoot(), XpertProjectShellComponent],
    providers: [
      provideRouter([]),
      { provide: Dialog, useValue: { open: dialogOpen } },
      {
        provide: PublicProjectSessionService,
        useValue: {
          unavailable: signal(false),
          allowedActions: signal([]),
          views: signal([{ slot: 'task.management' }, { slot: 'project.files' }])
        }
      },
      { provide: Store, useValue: { user$: of(null), selectedOrganization$: of(null) } },
      { provide: XpertProjectApiService, useValue: {} },
      {
        provide: XpertProjectFacade,
        useValue: {
          loadProject,
          project: signal({ id: 'example', name: 'Review' }),
          releaseProject: jest.fn(),
          projectLoading: signal(false),
          projectError: signal(null),
          projectAccess: signal(null)
        }
      }
    ]
  })
  const fixture = TestBed.createComponent(XpertProjectShellComponent)
  fixture.detectChanges()
  fixture.componentInstance.id.set('example')
  fixture.detectChanges()
  const header: HTMLElement = fixture.nativeElement.querySelector('header')
  expect(header.querySelector('h1')?.textContent?.trim()).toBe('Review')
  expect(header.querySelector('[aria-label="XP.XProject.ProjectConnectors"]')).toBeNull()
  fixture.componentInstance.openProjectConnectors()
  expect(dialogOpen).not.toHaveBeenCalled()
  const assistant = header.querySelector('xp-project-assistant-popover')
  expect(assistant?.querySelector('button')?.disabled).toBe(true)
  expect(assistant?.getAttribute('title')).toBe('ProjectShare.ReadOnlyHint')
  expect(
    header.querySelector('[aria-controls="project-details-panel"],[aria-label="XP.XProject.ProjectDetails"]')
  ).not.toBeNull()
  expect(header.querySelectorAll('nav a')).toHaveLength(5)
  expect(fixture.componentInstance.canOpen('files')).toBe(true)
  expect(fixture.componentInstance.canOpen('library')).toBe(false)
  expect(header.querySelectorAll('nav [aria-disabled="true"]:not([href])')).toHaveLength(3)
  expect(Array.from(header.querySelectorAll('a[href]'), (link) => link.getAttribute('href'))).toEqual([
    '/project/example',
    '/project/example/timeline'
  ])
  await fixture.componentInstance.retryProject()
  expect(loadProject).toHaveBeenCalledWith('example')
})

describe('Project shell route activation', () => {
  const loadProject = jest.fn()
  const handleError = jest.fn()
  const project = signal({ id: 'project-1', xperts: [{ id: 'expert' }] })
  const dialogOpen = jest.fn()
  const projectAccess = signal({ capabilities: { canUse: true, canRead: true, canManage: true } })

  beforeEach(() => {
    jest.clearAllMocks()
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        provideRouter([
          {
            path: 'project/:id',
            component: XpertProjectShellComponent,
            children: [
              ...['', 'config', 'timeline', 'pipelines', 'files', 'tasks'].map((path) => ({
                path,
                component: ProjectPageStubComponent
              })),
              routes.find((route) => route.path === ':id')!.children!.find((route) => route.path === 'assets')!
            ]
          }
        ]),
        {
          provide: XpertProjectFacade,
          useValue: {
            loadProject,
            project,
            releaseProject: jest.fn(),
            projectLoading: signal(false),
            projectError: signal(null),
            projectAccess
          }
        },
        { provide: Dialog, useValue: { open: dialogOpen } },
        { provide: BreakpointObserver, useValue: { observe: () => of({ matches: false }) } },
        { provide: ErrorHandler, useValue: { handleError } }
      ]
    }).overrideComponent(XpertProjectShellComponent, {
      set: {
        imports: [RouterOutlet],
        template: '<span data-active-tab>{{ activeTab() }}</span><router-outlet />'
      }
    })
  })

  afterEach(() => TestBed.resetTestingModule())

  it.each([
    ['', ''],
    ['/config', 'config'],
    ['/pipelines', 'timeline']
  ])('opens a Project directly at %s while child routes are activating', async (suffix, activeTab) => {
    const harness = await RouterTestingHarness.create()
    const shell = await harness.navigateByUrl(`/project/project-1${suffix}`, XpertProjectShellComponent)

    expect(shell.activeTab()).toBe(activeTab)
    expect(loadProject).toHaveBeenCalledWith('project-1')
    expect(handleError).not.toHaveBeenCalled()
  })

  it('keeps updating the active tab when navigating within the existing Project shell', async () => {
    const harness = await RouterTestingHarness.create()
    const shell = await harness.navigateByUrl('/project/project-1', XpertProjectShellComponent)

    for (const [path, activeTab] of [
      ['config', 'config'],
      ['files', 'files'],
      ['tasks', 'tasks'],
      ['timeline', 'timeline'],
      ['pipelines', 'timeline'],
      ['', '']
    ]) {
      const current = await harness.navigateByUrl(
        `/project/project-1${path ? `/${path}` : ''}`,
        XpertProjectShellComponent
      )
      expect(current).toBe(shell)
      expect(current.activeTab()).toBe(activeTab)
      expect(harness.routeNativeElement?.querySelector('[data-active-tab]')?.textContent).toBe(activeTab)
    }
    expect(handleError).not.toHaveBeenCalled()
  })

  it('only routes a usable bound expert to a temporary chat, clearing any previous thread', async () => {
    const harness = await RouterTestingHarness.create()
    const shell = await harness.navigateByUrl('/project/project-1?threadId=old', XpertProjectShellComponent)
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true)
    try {
      projectAccess.set({ capabilities: { ...projectAccess().capabilities, canUse: false } })
      shell.chatWithExpert('expert')
      projectAccess.set({ capabilities: { ...projectAccess().capabilities, canUse: true } })
      shell.chatWithExpert('other')
      expect(navigate).not.toHaveBeenCalled()
      shell.chatWithExpert('expert')
      expect(navigate).toHaveBeenCalledWith(
        [],
        expect.objectContaining({
          queryParams: { chat: 'open', xpert: 'expert', threadId: null }
        })
      )
    } finally {
      navigate.mockRestore()
    }
  })

  it('does not reuse the previous project binding while the next route loads', async () => {
    const harness = await RouterTestingHarness.create()
    const shell = await harness.navigateByUrl('/project/project-1', XpertProjectShellComponent)
    expect(shell.activeProject()?.id).toBe('project-1')
    await harness.navigateByUrl('/project/project-2')
    expect(shell.activeProject()).toBeNull()
    shell.openProjectConnectors()
    expect(dialogOpen).not.toHaveBeenCalled()
  })

  it('redirects legacy asset links to Files without losing organization or chat context', async () => {
    const harness = await RouterTestingHarness.create()
    const shell = await harness.navigateByUrl(
      '/project/project-1/assets?organizationId=org-1&chat=open',
      XpertProjectShellComponent
    )
    expect(shell.activeTab()).toBe('files')
    expect(shell.tabs.some((tab) => tab.path === 'assets')).toBe(false)
    expect(TestBed.inject(Router).url).toBe('/project/project-1/files?organizationId=org-1&chat=open')
  })

  it('opens the project connectors dialog with projectId and manager capability', async () => {
    const harness = await RouterTestingHarness.create()
    const shell = await harness.navigateByUrl('/project/project-1', XpertProjectShellComponent)

    shell.openProjectConnectors()

    expect(dialogOpen).toHaveBeenCalledWith(
      XpertProjectConnectorsDialogComponent,
      expect.objectContaining({
        data: { projectId: 'project-1', canManage: true }
      })
    )
  })
})

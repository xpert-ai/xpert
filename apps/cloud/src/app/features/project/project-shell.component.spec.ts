import { BreakpointObserver } from '@angular/cdk/layout'
import { Component, ErrorHandler } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { provideRouter, Router, RouterOutlet } from '@angular/router'
import { RouterTestingHarness } from '@angular/router/testing'
import { of } from 'rxjs'
import { XpertProjectShellComponent } from './project-shell.component'
import { XpertProjectFacade } from './project.facade'
import { routes } from './routes'

@Component({ standalone: true, template: '' })
class ProjectPageStubComponent {}

describe('Project shell route activation', () => {
  const loadProject = jest.fn()
  const handleError = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
    TestBed.configureTestingModule({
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
        { provide: XpertProjectFacade, useValue: { loadProject } },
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
})

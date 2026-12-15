import { Component, ErrorHandler, signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { provideRouter, Router } from '@angular/router'
import { RouterTestingHarness } from '@angular/router/testing'
import { TranslateModule } from '@ngx-translate/core'
import { of } from 'rxjs'
import { Store } from '@cloud/app/@core/state'
import { XpertProjectApiService } from './project-api.service'
import { XpertProjectFacade } from './project.facade'
import { XpertProjectShellComponent } from './project-shell.component'

// Keep the real shell, drag handle, buttons and router; isolate only the ChatKit connection.
jest.mock('../assistant/assistant-chatkit.runtime', () => ({
  sanitizeAssistantFrameUrl: (url: string) => url,
  injectHostedAssistantChatkitControl: () => () => null
}))

@Component({ standalone: true, template: '<p>Project content</p>' })
class ProjectPageStubComponent {}

describe('Project floating panel actions', () => {
  const handleError = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        provideRouter([
          {
            path: 'project/:id',
            component: XpertProjectShellComponent,
            children: ['', 'config', 'files'].map((path) => ({ path, component: ProjectPageStubComponent }))
          }
        ]),
        { provide: ErrorHandler, useValue: { handleError } },
        { provide: Store, useValue: { user$: of(null), selectedOrganization$: of(null) } },
        { provide: XpertProjectApiService, useValue: {} },
        {
          provide: XpertProjectFacade,
          useValue: {
            project: signal({ id: 'project-1', name: 'Production analysis', xperts: [] }),
            tasks: signal([]),
            releaseProject: jest.fn(),
            projectLoading: signal(false),
            projectError: signal(null),
            projectAccess: signal({ capabilities: { canUse: true, canRead: true } }),
            loadProject: jest.fn()
          }
        }
      ]
    })
  })

  afterEach(() => TestBed.resetTestingModule())

  async function open(path = 'config') {
    const harness = await RouterTestingHarness.create()
    const shell = await harness.navigateByUrl(
      `/project/project-1/${path}?chat=open&xpert=xpert-1&threadId=thread-1&view=skills`,
      XpertProjectShellComponent
    )
    await harness.fixture.whenStable()
    harness.detectChanges()
    const element = harness.routeNativeElement!
    return { harness, shell, element }
  }

  it('focuses the close button on open, closes on click and restores focus without losing the conversation', async () => {
    const { harness, shell, element } = await open()
    const close = element.querySelector<HTMLButtonElement>('[aria-label="XP.XProject.CloseProjectChat"]')!
    const trigger = element.querySelector<HTMLButtonElement>('button[aria-label="XP.XProject.ProjectDetails"]')!
    expect(trigger).not.toBeNull()
    const conversationUrl = TestBed.inject(Router).url
    expect(document.activeElement).toBe(close)
    close.click()
    await harness.fixture.whenStable()
    harness.detectChanges()

    expect(shell.chatPanelOpen()).toBe(false)
    expect(element.querySelector('#project-experts-panel')).toBeNull()
    expect(document.activeElement).toBe(trigger)
    expect(TestBed.inject(Router).parseUrl(TestBed.inject(Router).url).queryParams).toEqual({
      xpert: 'xpert-1',
      threadId: 'thread-1',
      view: 'skills'
    })
    expect(handleError).not.toHaveBeenCalled()

    // The old panel toggle was removed. A conversation deep link still restores its thread.
    await harness.navigateByUrl(conversationUrl, XpertProjectShellComponent)
    await harness.fixture.whenStable()
    harness.detectChanges()
    expect(shell.chatPanelOpen()).toBe(true)
    expect(shell.chatThreadId()).toBe('thread-1')
  })

  it.each(['config', 'files'])('reveals configuration and closes the panel from %s', async (path) => {
    const { harness, shell, element } = await open(path)
    element.querySelector<HTMLAnchorElement>('[aria-label="XP.XProject.ViewProjectConfiguration"]')!.click()
    await harness.fixture.whenStable()
    harness.detectChanges()

    expect(shell.activeTab()).toBe('config')
    expect(shell.chatPanelOpen()).toBe(false)
    expect(element.querySelector('#project-experts-panel')).toBeNull()
    expect(TestBed.inject(Router).url).toContain('/project/project-1/config?')
    expect(TestBed.inject(Router).parseUrl(TestBed.inject(Router).url).queryParams).toEqual({
      xpert: 'xpert-1',
      threadId: 'thread-1',
      view: 'skills'
    })
    expect(handleError).not.toHaveBeenCalled()
  })
})

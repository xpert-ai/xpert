import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { provideRouter } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { XpertProjectShellComponent } from './project-shell.component'
import { XpertProjectFacade } from './project.facade'
import { XpertProjectOverviewComponent } from './project-overview.component'

describe('project overview', () => {
  function setup(shared = false) {
    const selected = jest.fn()
    const facade = {
      tasks: signal<{ id: string; status: string; title: string }[]>([]),
      project: signal({
        id: 'test-project',
        description: 'Example project',
        xperts: [{ id: 'expert', title: 'Reviewer', description: 'Review changes' }]
      }),
      taskTotal: signal<number | null>(42),
      automationTotal: signal(0),
      conversationsTotal: signal<number | null>(6),
      conversationsError: signal<string | null>(null),
      activities: signal([{ id: 'event', summary: 'Created', createdAt: '2026-01-01' }]),
      projectLoading: signal(false),
      projectAccess: signal({ capabilities: { canUse: false } })
    }
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), XpertProjectOverviewComponent],
      providers: [
        provideRouter([]),
        {
          provide: XpertProjectShellComponent,
          useValue: {
            chatWithExpert: selected,
            canUseAssistant: () => !shared && facade.projectAccess().capabilities.canUse,
            canOpen: (path: string) => !shared || path !== 'tasks',
            tabLink: (path: string) => ['/project', 'test-project', path]
          }
        },
        { provide: XpertProjectFacade, useValue: facade }
      ]
    })
    const fixture = TestBed.createComponent(XpertProjectOverviewComponent)
    fixture.detectChanges()
    const root: HTMLElement = fixture.nativeElement
    return { fixture, root, facade, selected }
  }

  afterEach(() => TestBed.resetTestingModule())

  it('renders live totals and navigates to the task and conversation routes', () => {
    const { fixture, root, facade } = setup()
    expect(fixture.componentInstance.metrics().map((metric) => metric.value)).toEqual([42, 1, 6, 0])
    expect(root.textContent).toContain('Example project')
    expect(root.textContent).toContain('Created')
    expect(Array.from(root.querySelectorAll('a'), (link) => link.getAttribute('href'))).toEqual([
      '/project/test-project/timeline',
      '/project/test-project/tasks'
    ])
    facade.conversationsTotal.set(null)
    facade.conversationsError.set('Unavailable')
    fixture.detectChanges()
    expect(root.querySelector('[role=alert]')?.textContent).toContain('Unavailable')
    expect(root.textContent).toContain('—')
  })

  it('retains the conversation card without disclosing totals, errors or a member link', () => {
    const { root, facade, fixture } = setup(true)
    facade.conversationsError.set('private')
    fixture.detectChanges()
    expect(fixture.componentInstance.metrics().map((metric) => metric.value)).toEqual([42, 1, null, 0])
    expect(root.querySelector('[role=alert]')).toBeNull()
    expect(root.querySelector('a[aria-disabled=true]')?.getAttribute('href')).toBeNull()
    expect(root.querySelectorAll('a[href]')).toHaveLength(1)
    expect(root.querySelector('button')?.title).toBe('ProjectShare.ReadOnlyHint')
  })

  it('keeps the list of in-progress tasks alongside the overview totals', () => {
    const { fixture, root, facade } = setup()
    facade.tasks.set([
      { id: 't1', status: 'in_progress', title: 'Current task' },
      { id: 't2', status: 'completed', title: 'Previous task' }
    ])
    fixture.detectChanges()
    expect(root.textContent).toContain('Current task')
    expect(root.textContent).not.toContain('Previous task')
    expect(fixture.componentInstance.metrics()[0].value).toBe(42)
  })

  it('only lets users with project use access select a bound expert', () => {
    const { fixture, root, facade, selected } = setup()
    const expert = root.querySelector('button')!
    expect(expert.textContent).toContain('Reviewer')
    expert.click()
    expect(selected).not.toHaveBeenCalled()
    facade.projectAccess.set({ capabilities: { canUse: true } })
    fixture.detectChanges()
    expert.click()
    expect(selected).toHaveBeenCalledWith('expert')
    facade.projectLoading.set(true)
    fixture.detectChanges()
    expect(expert.disabled).toBe(true)
  })
})

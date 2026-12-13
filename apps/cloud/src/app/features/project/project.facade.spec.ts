import { HttpErrorResponse } from '@angular/common/http'
import { TestBed } from '@angular/core/testing'
import type { IChatConversation, IXpertProject, TXpertProjectAccessSummary } from '@xpert-ai/contracts'
import { ApplicationRef, signal } from '@angular/core'
import { firstValueFrom, of, Subject, throwError } from 'rxjs'
import { XpertTaskService } from '../../@core'
import { XpertProjectApiService, type XpertProjectOverview } from './project-api.service'
import { PublicProjectSessionService } from '../../@core/services/public-project-session.service'
import { XpertProjectFacade } from './project.facade'

describe('XpertProjectFacade', () => {
  let api: {
    list: jest.Mock
    create: jest.Mock
    createTask: jest.Mock
    get: jest.Mock
    overview: jest.Mock
    instructions: jest.Mock
    skills: jest.Mock
    access: jest.Mock
    transcript: jest.Mock
    conversations: jest.Mock
  }
  let taskService: { getAll: jest.Mock }

  beforeEach(() => {
    api = {
      list: jest.fn(),
      create: jest.fn(),
      createTask: jest.fn(),
      get: jest.fn(),
      overview: jest.fn(),
      instructions: jest.fn(),
      skills: jest.fn(),
      access: jest.fn(),
      transcript: jest.fn(),
      conversations: jest.fn().mockReturnValue(of({ items: [], total: 0 }))
    }
    taskService = { getAll: jest.fn() }

    TestBed.configureTestingModule({
      providers: [
        XpertProjectFacade,
        {
          provide: XpertProjectApiService,
          useValue: api
        },
        {
          provide: XpertTaskService,
          useValue: taskService
        }
      ]
    })
  })

  it('opens the authorized overview without invoking signed-in project APIs or inheriting member access', async () => {
    const summary = { project: { id: 'reader' }, taskTotal: 3, automationTotal: 1, activities: [] }
    const session = {
      start: jest.fn().mockResolvedValue(summary),
      close: jest.fn(),
      allowedActions: () => [],
      views: () => [{ slot: 'task.management' }]
    }
    TestBed.configureTestingModule({ providers: [{ provide: PublicProjectSessionService, useValue: session }] })
    const facade = TestBed.inject(XpertProjectFacade)
    await expect(facade.loadProject('reader')).resolves.toEqual(summary.project)
    expect(facade.taskTotal()).toBe(3)
    expect(facade.access.canOpen('timeline')).toBe(true)
    expect(facade.access.canOpen('files')).toBe(false)
    facade.projectAccess.set({
      role: 'owner',
      capabilities: { canRead: true, canEdit: true, canManage: true, canUse: true }
    })
    expect(facade.canReadConversations()).toBe(false)
    expect(facade.access.can('assistant.use', facade.projectAccess())).toBe(false)
    await facade.loadConversations()
    for (const call of Object.values(api)) expect(call).not.toHaveBeenCalled()
    expect(taskService.getAll).not.toHaveBeenCalled()
    facade.releaseProject()
    expect(session.close).toHaveBeenCalledWith(false)
    expect(facade.project()).toBeNull()
  })

  it('loads granted project history and stops resolving messages on a project change or permission loss', async () => {
    const summary = { project: { id: 'shared' }, taskTotal: 1, automationTotal: 0, activities: [] }
    const session = {
      start: jest.fn().mockResolvedValue(summary),
      close: jest.fn(),
      allowedActions: signal(['conversation.read']),
      views: signal([])
    }
    TestBed.configureTestingModule({ providers: [{ provide: PublicProjectSessionService, useValue: session }] })
    const facade = TestBed.inject(XpertProjectFacade)
    api.conversations.mockReturnValue(of({ items: [{ id: 'one' }], total: 1 }))
    api.transcript.mockReturnValue(of({ title: 'Chat', messages: [] }))
    await facade.loadProject('shared')
    expect(api.conversations).toHaveBeenCalledWith('shared')
    await TestBed.inject(ApplicationRef).whenStable()
    expect(facade.conversationsTotal()).toBe(1)
    expect(facade.canUseAssistant()).toBe(false)
    await expect(firstValueFrom(facade.transcript('shared', 'one'))).resolves.toMatchObject({ title: 'Chat' })
    await expect(firstValueFrom(facade.transcript('different', 'one'))).rejects.toThrow()
    session.allowedActions.set([])
    await expect(firstValueFrom(facade.transcript('shared', 'one'))).rejects.toThrow()
    expect(api.transcript).toHaveBeenCalledTimes(1)
    expect(api.access).not.toHaveBeenCalled()
    expect(api.instructions).not.toHaveBeenCalled()
  })

  it('discards a late visitor overview after switching projects and never falls back to a member read', async () => {
    let finish: (value: unknown) => void
    const session = {
      start: jest
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finish = resolve
            })
        )
        .mockRejectedValueOnce(new Error('private')),
      close: jest.fn()
    }
    TestBed.configureTestingModule({ providers: [{ provide: PublicProjectSessionService, useValue: session }] })
    const facade = TestBed.inject(XpertProjectFacade)
    const old = facade.loadProject('old')
    await facade.loadProject('private')
    finish!({ project: { id: 'old' }, taskTotal: 3, activities: [] })
    await old
    expect(facade.project()).toBeNull()
    expect(api.get).not.toHaveBeenCalled()
    expect(session.close).toHaveBeenCalledWith()
  })

  afterEach(() => {
    TestBed.resetTestingModule()
  })

  it('preserves the server error when loading projects fails', async () => {
    api.list.mockReturnValue(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 403,
            error: { message: 'Project permission is required' }
          })
      )
    )

    const facade = TestBed.inject(XpertProjectFacade)

    await facade.loadProjects()

    expect(facade.projects()).toEqual([])
    expect(facade.error()).toBe('Project permission is required')
  })

  it('does not let an older list response remove a newly created project', async () => {
    const pendingList = new Subject<{ items: IXpertProject[]; total: number }>()
    const project = { id: 'project-new', name: 'New project', status: 'active' } as IXpertProject
    api.list.mockReturnValue(pendingList)
    api.create.mockReturnValue(of(project))
    const facade = TestBed.inject(XpertProjectFacade)

    const loadPromise = facade.loadProjects()
    await facade.createProject({ name: project.name })
    pendingList.next({ items: [], total: 0 })
    pendingList.complete()
    await loadPromise

    expect(facade.projects()).toEqual([project])
    expect(facade.loading()).toBe(false)
  })

  it('stops blocking the project shell as soon as the project record loads', async () => {
    const project = { id: 'project-1', name: 'Project one', status: 'active' } as IXpertProject
    const pendingOverview = new Subject<XpertProjectOverview>()
    api.get.mockReturnValue(of(project))
    api.overview.mockReturnValue(pendingOverview)
    api.instructions.mockReturnValue(of({ content: '' }))
    api.skills.mockReturnValue(of({ items: [] }))
    const access = new Subject<TXpertProjectAccessSummary>()
    api.access.mockReturnValue(access)
    taskService.getAll.mockReturnValue(of({ items: [], total: 0 }))
    const facade = TestBed.inject(XpertProjectFacade)

    const result = await facade.loadProject(project.id)

    expect(result).toBe(project)
    expect(facade.project()).toBe(project)
    expect(facade.projectLoading()).toBe(false)
    expect(facade.error()).toBeNull()
    expect(api.conversations).not.toHaveBeenCalled()
    expect(api.instructions).not.toHaveBeenCalled()
    expect(facade.access.canOpen('timeline', facade.projectAccess())).toBe(false)
    access.next({ role: 'member', capabilities: { canRead: true, canEdit: false, canManage: false, canUse: true } })
    await Promise.resolve()
    expect(api.conversations).toHaveBeenCalledWith(project.id)
    expect(api.instructions).toHaveBeenCalledWith(project.id)
    expect(facade.access.canOpen('timeline', facade.projectAccess())).toBe(true)

    expect(facade.taskTotal()).toBeNull()
    expect(facade.automationTotal()).toBeNull()
    pendingOverview.next({
      ...emptyOverview(project),
      tasks: { items: [], total: 42 },
      automations: { items: [], total: 3 }
    })
    pendingOverview.complete()
    await Promise.resolve()
    expect(facade.taskTotal()).toBe(42)
    expect(facade.automationTotal()).toBe(3)
  })

  it('increments a paginated task total without adding a late task to a different project', async () => {
    const facade = TestBed.inject(XpertProjectFacade)
    facade.project.set({ id: 'project' } as IXpertProject)
    facade.taskTotal.set(150)
    api.createTask.mockReturnValue(of({ id: 'task' }))
    await facade.createTask({ title: 'Next' })
    expect(facade.taskTotal()).toBe(151)
    const pending = facade.createTask({ title: 'Last' })
    facade.project.set({ id: 'other' } as IXpertProject)
    facade.tasks.set([])
    facade.taskTotal.set(0)
    await pending
    expect(facade.taskTotal()).toBe(0)
    expect(facade.tasks()).toEqual([])
  })

  function authorizeRead(facade: XpertProjectFacade, id: string) {
    facade.project.set({ id } as IXpertProject)
    facade.projectAccess.set({
      role: 'member',
      capabilities: { canRead: true, canEdit: false, canManage: false, canUse: false }
    })
  }

  it('does not request conversations without a matching member grant', async () => {
    const facade = TestBed.inject(XpertProjectFacade)
    facade.project.set({ id: 'project-1' } as IXpertProject)
    await facade.loadConversations('project-1')
    authorizeRead(facade, 'project-1')
    await facade.loadConversations('project-2')
    expect(api.conversations).not.toHaveBeenCalled()
    expect(facade.conversationsTotal()).toBeNull()
  })

  it('uses the server conversation total and distinguishes a failed count from an empty project', async () => {
    const facade = TestBed.inject(XpertProjectFacade)
    authorizeRead(facade, 'project-1')
    api.conversations.mockReturnValue(of({ items: [{ id: 'conversation-1' }], total: 120 }))
    await facade.loadConversations('project-1')
    expect(facade.conversations()).toHaveLength(1)
    expect(facade.conversationsTotal()).toBe(120)

    api.conversations.mockReturnValue(of({ items: [], total: 0 }))
    await facade.loadConversations('project-1')
    expect(facade.conversationsTotal()).toBe(0)

    api.conversations.mockReturnValue(throwError(() => new Error('Conversation access denied')))
    await facade.loadConversations('project-1')
    expect(facade.conversationsTotal()).toBeNull()
    expect(facade.conversationsError()).toBe('Conversation access denied')
    expect(facade.conversationsLoading()).toBe(false)
  })

  it('discards conversation responses from a previous project', async () => {
    const pending = new Subject<{ items: IChatConversation[]; total: number }>()
    api.conversations.mockReturnValueOnce(pending).mockReturnValueOnce(of({ items: [], total: 7 }))
    const facade = TestBed.inject(XpertProjectFacade)
    authorizeRead(facade, 'project-1')
    const first = facade.loadConversations('project-1')
    expect(facade.conversationsTotal()).toBeNull()
    expect(facade.conversationsLoading()).toBe(true)
    authorizeRead(facade, 'project-2')
    await facade.loadConversations('project-2')
    pending.next({ items: [], total: 99 })
    pending.complete()
    await first
    expect(facade.conversationsTotal()).toBe(7)
    expect(facade.conversationsError()).toBeNull()
    expect(facade.conversationsLoading()).toBe(false)
  })
})

function emptyOverview(project: IXpertProject): XpertProjectOverview {
  return {
    project,
    plans: [],
    tasks: [],
    assets: [],
    activities: [],
    automations: []
  }
}

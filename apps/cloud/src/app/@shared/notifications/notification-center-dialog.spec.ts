import { Dialog, DialogRef } from '@angular/cdk/dialog'
import { provideHttpClient } from '@angular/common/http'
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing'
import { signal } from '@angular/core'
import { ComponentFixture, TestBed } from '@angular/core/testing'
import { Router } from '@angular/router'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import type { Announcement, UserNotification } from '@xpert-ai/contracts'
import { Subject } from 'rxjs'
import { UserNotificationsService } from '../../@core/services/user-notifications.service'
import { WorkbenchEntryNavigation } from '../../@core/services/workbench-entry-navigation.service'
import { AnnouncementDialogComponent } from './announcement-dialog.component'
import { NotificationCenterComponent } from './notification-center.component'

jest.mock('../../@core/services/user-notifications.service', () => ({ UserNotificationsService: class {} }))

const createdAt = '2026-01-01T00:00:00Z'
const output = (id: string, ...titles: string[]): UserNotification => ({
  id,
  kind: 'agent.output',
  titles,
  createdAt,
  readAt: null,
  action: null,
  source: { type: 'agent_output', deliveryId: id }
})
const announcement: Announcement = {
  id: 'notice',
  title: 'Maintenance',
  body: 'Planned maintenance',
  category: 'maintenance',
  severity: 'info',
  clients: ['web'],
  status: 'published',
  revision: 1,
  startsAt: createdAt,
  createdAt,
  expiresAt: null,
  dismissedAt: null,
  action: null
}
const first = output('first', 'First result')
const page = (items: UserNotification[], nextOffset?: number) => ({
  items,
  hasMore: nextOffset !== undefined,
  nextOffset: nextOffset ?? 0
})

describe('Notification center dialog', () => {
  const service = {
    snapshot: signal(0),
    notifications: jest.fn(),
    history: jest.fn(),
    read: jest.fn(),
    announcement: jest.fn(),
    dismiss: jest.fn()
  }
  const dialog = { open: jest.fn() }
  const close = jest.fn()
  const navigate = jest.fn()
  const open = jest.fn()
  let fixture: ComponentFixture<NotificationCenterComponent>
  let center: NotificationCenterComponent
  let root: HTMLElement
  let http: HttpTestingController
  function button(selector: string) {
    const element = root.querySelector<HTMLButtonElement>(selector)
    if (!element) throw new Error(`Missing button: ${selector}`)
    return element
  }
  const previous = () => button('footer button:first-of-type')
  const next = () => button('footer button:last-of-type')
  async function render() {
    fixture.detectChanges()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    fixture.detectChanges()
  }
  async function click(element: HTMLButtonElement) {
    element.click()
    await render()
  }

  beforeEach(() => {
    jest.resetAllMocks()
    service.notifications.mockResolvedValue(page([]))
    service.history.mockResolvedValue({ items: [], total: 0 })
    TestBed.configureTestingModule({
      imports: [NotificationCenterComponent, TranslateModule.forRoot()],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: DialogRef, useValue: { close } },
        { provide: Dialog, useValue: dialog },
        { provide: Router, useValue: { navigate } },
        { provide: UserNotificationsService, useValue: service },
        { provide: WorkbenchEntryNavigation, useValue: { open } }
      ]
    })
    fixture = TestBed.createComponent(NotificationCenterComponent)
    root = fixture.nativeElement
    center = fixture.componentInstance
    http = TestBed.inject(HttpTestingController)
  })
  afterEach(() => {
    http.verify()
    TestBed.resetTestingModule()
  })

  it('loads preferences only from the header and collapses without losing the list', async () => {
    service.notifications.mockResolvedValue(page([first]))
    await render()
    const toggle = button('header [aria-controls="notification-preferences"]')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    http.expectNone((req) => req.url.endsWith('/preferences'))
    await click(toggle)
    http
      .expectOne((req) => req.url.endsWith('/preferences'))
      .flush({
        kinds: [{ key: 'reminder', label: { en_US: 'Reminders' } }],
        channels: [],
        preferences: []
      })
    await render()
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(root.textContent).toContain('Reminders')
    await click(toggle)
    expect(root.querySelector('xp-output-preferences section')).toBeNull()
    expect(root.textContent).toContain('First result')
  })

  it('shows only the active empty state, with no empty heading or badge', async () => {
    await render()
    expect(button('#notification-recent').getAttribute('aria-selected')).toBe('true')
    expect(root.querySelector('h3')).toBeNull()
    expect(root.querySelector('nav z-badge')).toBeNull()
    expect(root.querySelector('z-empty')?.textContent).toContain('XP.Notifications.Empty')
    await click(button('#notification-announcements'))
    expect(root.querySelector('z-empty')?.textContent).toContain('XP.Notifications.EmptyAnnouncements')
    expect(root.querySelectorAll('z-empty')).toHaveLength(1)
  })

  it('wraps read and unread rows, expands grouped results, and opens a single result directly', async () => {
    const group = output('group', 'Primary', 'Summary', 'Another')
    const single = { ...first, readAt: createdAt }
    service.notifications.mockResolvedValue(page([group, single]))
    const action = {
      type: 'open_conversation',
      conversationId: 'conversation',
      assistantId: 'assistant',
      threadId: null
    }
    service.read
      .mockResolvedValueOnce({
        items: [
          { id: 'one', title: 'Detail', fields: [{ label: { en_US: 'Status' }, value: 'Complete' }] },
          { id: 'two', title: 'Open', action }
        ]
      })
      .mockResolvedValueOnce({ items: [{ id: 'one', title: 'Single', action }] })
    await render()
    const rows = root.querySelectorAll<HTMLButtonElement>('li > button')
    expect(rows[0].querySelector('.bg-primary')).toBeTruthy()
    expect(rows[0].querySelector('.truncate')).toBeNull()
    expect(rows[0].textContent).toContain('Summary')
    expect(rows[0].querySelector('time')?.getAttribute('datetime')).toBe(createdAt)
    expect(rows[1].querySelector('.bg-primary')).toBeNull()
    expect(rows[1].querySelector('.font-normal.text-muted-foreground')).toBeTruthy()
    await click(rows[0])
    expect(rows[0].getAttribute('aria-expanded')).toBe('true')
    expect(rows[0].querySelector('.bg-primary')).toBeNull()
    expect(root.querySelector('dd')?.textContent).toContain('Complete')
    expect(navigate).not.toHaveBeenCalled()
    await click(rows[0])
    expect(root.querySelector('dd')).toBeNull()
    await click(rows[1])
    expect(navigate).toHaveBeenCalledWith(['/chat/c', 'conversation'])
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('opens completed tasks and Pipeline workbench entries from the rendered rows', async () => {
    const action = {
      type: 'open_conversation',
      conversationId: 'result',
      assistantId: 'assistant',
      threadId: null
    } as const
    const completed: UserNotification = {
      id: 'task',
      kind: 'agent.completed',
      createdAt,
      readAt: null,
      action,
      source: {
        type: 'scheduled_task',
        taskId: 'task',
        executionId: 'run',
        assistantId: 'assistant',
        conversationId: 'result'
      }
    }
    const workbench = {
      target: 'project.pipelines',
      organizationId: null,
      projectId: 'project',
      pipelineInstanceId: 'instance',
      pipelineRoundId: 'round'
    } as const
    const pipeline: UserNotification = {
      id: 'failure',
      kind: 'pipeline.event',
      createdAt,
      readAt: null,
      action: null,
      source: { type: 'project_pipeline', projectId: 'project', auditId: 'audit', eventId: 'event' },
      presentation: { title: 'Import was interrupted', eventKind: 'pipeline.error', runTerminal: true, workbench }
    }
    service.notifications.mockResolvedValue(page([completed, pipeline]))
    service.read.mockResolvedValueOnce({ notification: completed }).mockResolvedValueOnce({ notification: pipeline })
    open.mockResolvedValue(true)
    await render()
    await click(button('li:first-child button'))
    expect(navigate).toHaveBeenCalledWith(['/chat/c', 'result'])
    await click(button('li:last-child button'))
    expect(open).toHaveBeenCalledWith(workbench)
    expect(close).toHaveBeenCalledTimes(2)
  })

  const reviewEntry = {
    target: 'workbench.view',
    assistantId: 'assistant',
    organizationId: null,
    projectId: null,
    viewKey: 'review',
    selectionId: 'entry'
  } as const
  const pending: UserNotification = {
    id: 'review',
    kind: 'action.required',
    source: { type: 'action', provider: 'review', key: 'entry', version: '1' },
    action: null,
    createdAt,
    readAt: null,
    presentation: { title: 'Review report', state: 'pending', workbench: reviewEntry }
  }

  it('puts pending actions above recent rows and opens the current destination', async () => {
    service.notifications.mockResolvedValue(page([first, pending]))
    service.read.mockResolvedValue({ notification: pending })
    open.mockResolvedValue(true)
    await render()
    expect(root.textContent.indexOf('Review report')).toBeLessThan(root.textContent.indexOf('First result'))
    expect(root.querySelectorAll('li')).toHaveLength(1)
    await click(button('article button'))
    expect(open).toHaveBeenCalledWith(reviewEntry)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('maintains independent announcement pagination, total badge and dismissal on detail close', async () => {
    const closed = new Subject<string>()
    dialog.open.mockReturnValue({ closed, close: jest.fn() })
    service.history
      .mockResolvedValueOnce({ items: [announcement], total: 2 })
      .mockResolvedValueOnce({ items: [{ ...announcement, id: 'later' }], total: 2 })
      .mockResolvedValueOnce({ items: [announcement], total: 2 })
    service.announcement.mockResolvedValue(announcement)
    await render()
    expect(service.history).toHaveBeenCalledWith(0, 10)
    expect(root.querySelector('nav z-badge')?.textContent).toContain('2')
    expect(root.querySelector('z-empty')).toBeTruthy()
    await click(button('#notification-announcements'))
    await click(next())
    expect(service.history).toHaveBeenLastCalledWith(1, 10)
    expect(next().disabled).toBe(true)
    await click(button('#notification-recent'))
    expect(center.pager().page()).toBe(1)
    await click(button('#notification-announcements'))
    expect(center.pager().page()).toBe(2)
    await click(previous())
    expect(service.history).toHaveBeenLastCalledWith(0, 10)
    await click(button('li button'))
    expect(dialog.open).toHaveBeenCalledWith(
      AnnouncementDialogComponent,
      expect.objectContaining({ data: announcement })
    )
    expect(service.dismiss).not.toHaveBeenCalled()
    closed.next('dismiss')
    expect(service.dismiss).toHaveBeenCalledWith(announcement.id)
  })

  function deferred<T>() {
    let resolve!: (value: T) => void
    const promise = new Promise<T>((done) => {
      resolve = done
    })
    return { promise, resolve }
  }

  async function snapshot() {
    service.snapshot.update((n) => n + 1)
    await render()
  }

  it('uses server offsets in both directions and coalesces snapshots during navigation', async () => {
    const turn = deferred<ReturnType<typeof page>>()
    service.notifications
      .mockResolvedValueOnce(page([first], 17))
      .mockReturnValueOnce(turn.promise)
      .mockResolvedValueOnce(page([output('fresh', 'New page')], 35))
      .mockResolvedValueOnce(page([output('refreshed', 'Refreshed page')], 35))
      .mockResolvedValueOnce(page([output('last', 'Last page')]))
      .mockResolvedValueOnce(page([first], 35))
      .mockResolvedValueOnce(page([first], 17))
    await render()
    expect(previous().disabled).toBe(true)
    await click(next())
    expect(root.querySelector('[xpDialogBody]')?.getAttribute('aria-busy')).toBe('true')
    expect(previous().disabled && next().disabled).toBe(true)
    await click(next())
    expect(service.notifications).toHaveBeenCalledTimes(2)
    await snapshot()
    await snapshot()
    expect(service.notifications).toHaveBeenCalledTimes(2)
    expect(center.inbox.pageOffsets()).toEqual([0])
    turn.resolve(page([first]))
    await render()
    expect(center.inbox.pageOffsets()).toEqual([0, 17])
    expect(root.textContent).toContain('New page')
    await snapshot()
    expect(root.textContent).toContain('Refreshed page')
    await click(next())
    expect(next().disabled).toBe(true)
    expect(center.inbox.pageOffsets()).toEqual([0, 17, 35])
    await click(previous())
    await click(previous())
    expect(service.notifications.mock.calls).toEqual([
      [0, 10],
      [17, 10],
      [17, 10],
      [17, 10],
      [35, 10],
      [17, 10],
      [0, 10]
    ])
    expect(previous().disabled).toBe(true)
  })

  it('keeps the failed destination through a live refresh and rejects a stalled cursor after retry', async () => {
    service.notifications
      .mockResolvedValueOnce(page([first], 13))
      .mockImplementationOnce(async () => {
        throw new Error('offline')
      })
      .mockResolvedValueOnce(page([first], 16))
      .mockResolvedValueOnce(page([first], 13))
    await render()
    await click(next())
    expect(center.inbox.page()).toBe(1)
    expect(root.querySelector('z-alert')).toBeTruthy()
    await snapshot()
    expect(root.querySelector('z-alert')).toBeTruthy()
    await click(button('z-tab-nav-panel > button'))
    expect(service.notifications.mock.calls).toEqual([
      [0, 10],
      [13, 10],
      [0, 10],
      [13, 10]
    ])
    expect(center.inbox.page()).toBe(2)
    expect(next().disabled).toBe(true)
    expect(root.querySelector('z-alert')).toBeNull()
  })

  it('commits the requested page under continuous snapshots and lets users leave during refresh', async () => {
    const requests = Array.from({ length: 7 }, () => deferred<ReturnType<typeof page>>())
    service.notifications.mockResolvedValueOnce(page([first], 10))
    for (const request of requests) service.notifications.mockReturnValueOnce(request.promise)
    service.notifications.mockResolvedValueOnce(page([first], 10))
    await render()
    await click(next())
    for (const request of requests.slice(0, -1)) {
      await snapshot()
      request.resolve(page([output('second', 'Second page')]))
      await render()
      expect(center.inbox.page()).toBe(2)
      expect(previous().disabled).toBe(false)
      expect(next().disabled).toBe(true)
    }
    await click(previous())
    requests[6].resolve(page([]))
    await render()
    expect(center.inbox.pageOffsets()).toEqual([0])
    expect(center.notifications()).toEqual([first])
  })

  it('abandons a failed navigation when a different destination is chosen', async () => {
    service.notifications
      .mockResolvedValueOnce(page([first], 10))
      .mockResolvedValueOnce(page([first], 20))
      .mockImplementationOnce(async () => {
        throw new Error('offline')
      })
      .mockResolvedValueOnce(page([first], 10))
    await render()
    await click(next())
    await click(next())
    expect(center.failed()).toBe(true)
    await click(previous())
    expect(center.failed()).toBe(false)
    expect(center.inbox.pageOffsets()).toEqual([0])
  })

  it.each([0.5, 100001, 0])('rejects an invalid next offset of %s', async (offset) => {
    service.notifications.mockResolvedValue(page([first], offset))
    await render()
    expect(next().disabled).toBe(true)
    await click(next())
    expect(service.notifications).toHaveBeenCalledTimes(1)
  })

  const groupA = output('a', 'Group A', 'Summary')
  const groupB = output('b', 'Group B', 'Summary')
  const action = { type: 'open_conversation', conversationId: 'conversation', assistantId: 'assistant', threadId: null }
  const details = {
    items: [
      { id: 'one', title: 'One', action },
      { id: 'two', title: 'Two' }
    ]
  }

  it('ignores old reads across page turns and disables rows until the new page arrives', async () => {
    const read = deferred<typeof details>()
    const turn = deferred<ReturnType<typeof page>>()
    service.notifications.mockResolvedValueOnce(page([groupA], 10)).mockReturnValueOnce(turn.promise)
    service.read.mockReturnValueOnce(read.promise).mockResolvedValueOnce(details)
    await render()
    await click(button('li button'))
    await click(next())
    const old = button('li button')
    expect(old.disabled).toBe(true)
    await click(old)
    await center.open(groupA)
    expect(service.read).toHaveBeenCalledTimes(1)
    turn.resolve(page([groupB]))
    await render()
    await click(button('li button'))
    read.resolve(details)
    await render()
    expect(center.expanded()?.id).toBe(groupB.id)
    expect(button('li button').getAttribute('aria-expanded')).toBe('true')
  })

  it('keeps the latest expanded group and clears it only when it leaves the current page', async () => {
    const read = deferred<typeof details>()
    service.notifications
      .mockResolvedValueOnce(page([groupA, groupB]))
      .mockResolvedValueOnce(page([{ ...groupB }]))
      .mockResolvedValueOnce(page([]))
    service.read.mockReturnValueOnce(read.promise).mockResolvedValueOnce(details)
    await render()
    const earlier = center.open(groupA)
    await center.open(groupB)
    read.resolve(details)
    await earlier
    expect(center.expanded()?.id).toBe(groupB.id)
    await snapshot()
    expect(center.expanded()?.id).toBe(groupB.id)
    await snapshot()
    expect(center.expanded()).toBeNull()
  })

  it('cancels pending member navigation when the group is manually collapsed', async () => {
    const read = deferred<typeof details>()
    service.notifications.mockResolvedValue(page([groupA]))
    service.read.mockResolvedValueOnce(details).mockReturnValueOnce(read.promise)
    await render()
    await click(button('li button'))
    await click(button('li li button'))
    await click(button('li button'))
    read.resolve(details)
    await render()
    expect(center.expanded()).toBeNull()
    expect(navigate).not.toHaveBeenCalled()
    expect(close).not.toHaveBeenCalled()
  })

  it('invalidates notification and announcement requests even after returning to their tabs', async () => {
    const item = deferred<{ items: typeof details.items }>()
    const notice = deferred<Announcement>()
    service.notifications.mockResolvedValue(page([first]))
    service.history.mockResolvedValue({ items: [announcement], total: 1 })
    service.read.mockReturnValueOnce(item.promise)
    service.announcement.mockReturnValueOnce(notice.promise)
    await render()
    await click(button('li button'))
    await click(button('#notification-announcements'))
    await click(button('li button'))
    await click(button('#notification-recent'))
    item.resolve({ items: [details.items[0]] })
    await render()
    await click(button('#notification-announcements'))
    notice.resolve(announcement)
    await render()
    expect(dialog.open).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
    expect(close).not.toHaveBeenCalled()
  })

  it('ignores a stale read failure and a response after destruction', async () => {
    const stale = deferred<void>()
    const destroyed = deferred<typeof details>()
    service.notifications.mockResolvedValue(page([groupA, groupB]))
    service.read
      .mockImplementationOnce(async () => {
        await stale.promise
        throw new Error('offline')
      })
      .mockResolvedValueOnce(details)
      .mockReturnValueOnce(destroyed.promise)
    await render()
    const old = center.open(groupA)
    await center.open(groupB)
    stale.resolve()
    await old
    expect(center.failed()).toBe(false)
    expect(center.expanded()?.id).toBe(groupB.id)
    const last = center.open(groupA, 'one')
    fixture.destroy()
    destroyed.resolve(details)
    await last
    expect(navigate).not.toHaveBeenCalled()
    expect(close).not.toHaveBeenCalled()
  })

  it('does not navigate to a workbench for a row removed by a snapshot', async () => {
    const read = deferred<{ notification: UserNotification }>()
    service.notifications.mockResolvedValueOnce(page([pending])).mockResolvedValueOnce(page([]))
    service.read.mockReturnValueOnce(read.promise)
    await render()
    await click(button('article button'))
    await snapshot()
    read.resolve({ notification: pending })
    await render()
    expect(open).not.toHaveBeenCalled()
    expect(close).not.toHaveBeenCalled()
    expect(center.failed()).toBe(false)
  })

  it('discards queued refreshes and an unfinished page turn on destruction', async () => {
    const turn = deferred<ReturnType<typeof page>>()
    service.notifications.mockResolvedValueOnce(page([first], 10)).mockReturnValueOnce(turn.promise)
    await render()
    const navigation = center.inbox.next()
    await snapshot()
    fixture.destroy()
    turn.resolve(page([groupB]))
    await navigation
    expect(service.notifications).toHaveBeenCalledTimes(2)
    expect(center.inbox.pageOffsets()).toEqual([0])
    expect(center.notifications()).toEqual([first])
  })

  it('shows the full timestamp on row focus without nesting focus targets', async () => {
    service.notifications.mockResolvedValue(page([first]))
    await render()
    const row = button('li button')
    const time = row.querySelector('time')
    const exact = center.notificationTime(createdAt).exact
    expect(time?.tabIndex).toBe(-1)
    expect(time?.getAttribute('aria-label')).toBe(exact)
    row.focus()
    await new Promise<void>((resolve) => setTimeout(resolve, 240))
    fixture.detectChanges()
    expect(document.activeElement).toBe(row)
    expect(document.querySelector('.cdk-overlay-container')?.textContent).toContain(exact)
  })

  it('allows long delivery labels and tab text to wrap alongside the count', async () => {
    const translation = TestBed.inject(TranslateService)
    const label = 'Notification delivery settings for email and in-app messages'
    translation.setTranslation('en-US', {
      XP: {
        Notifications: { DeliverySettings: label, Results: 'Recent notifications', Announcements: 'Announcements' }
      }
    })
    translation.use('en-US')
    service.history.mockResolvedValue({ items: [announcement], total: 99 })
    await render()
    const settings = button('header [aria-controls]')
    expect(settings.textContent).toContain(label)
    expect(settings.classList).toContain('max-w-full')
    expect(settings.classList).toContain('whitespace-normal')
    expect(button('#notification-recent').classList).toContain('shrink')
    expect(button('#notification-announcements').querySelector('z-badge')?.textContent).toContain('99')
  })
})

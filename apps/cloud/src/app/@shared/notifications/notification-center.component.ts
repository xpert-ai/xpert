import { Dialog, DialogRef } from '@angular/cdk/dialog'
import {
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  linkedSignal,
  OnDestroy,
  OnInit,
  signal,
  untracked,
  viewChild
} from '@angular/core'
import { Router } from '@angular/router'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { Announcement, outputWorkbenchEntry, UserNotification } from '@xpert-ai/contracts'
import {
  XpDialogFrameImports,
  XpI18nPipe,
  ZardBadgeComponent,
  ZardTabNavBarDirective,
  ZardTabNavLinkDirective,
  ZardTabNavPanelComponent,
  ZardButtonComponent,
  ZardIconComponent,
  ZardAlertComponent,
  ZardEmptyComponent,
  ZardTooltipImports
} from '@xpert-ai/headless-ui'
import { UserNotificationsService } from '../../@core/services/user-notifications.service'
import { OutputPreferencesComponent } from './output-preferences.component'
import { openConversation } from './open-conversation'
import { AnnouncementDialogComponent } from './announcement-dialog.component'
import { WorkbenchEntryNavigation } from '../../@core/services/workbench-entry-navigation.service'
import { NotificationPager, PAGE_SIZE } from './notification-pager'
import { formatDisplayTime } from '../../../../../../libs/utils/date-time'

interface ExpandedOutput {
  id: string
  items: NonNullable<Awaited<ReturnType<UserNotificationsService['read']>>['items']>
}

@Component({
  standalone: true,
  selector: 'xp-notification-center',
  imports: [
    OutputPreferencesComponent,
    XpI18nPipe,
    TranslateModule,
    ...XpDialogFrameImports,
    ZardBadgeComponent,
    ZardTabNavBarDirective,
    ZardTabNavLinkDirective,
    ZardTabNavPanelComponent,
    ZardButtonComponent,
    ZardIconComponent,
    ZardAlertComponent,
    ZardEmptyComponent,
    ...ZardTooltipImports
  ],
  templateUrl: './notification-center.component.html'
})
export class NotificationCenterComponent implements OnInit, OnDestroy {
  readonly ref = inject(DialogRef)
  private readonly service = inject(UserNotificationsService)
  private readonly dialog = inject(Dialog)
  readonly language = inject(TranslateService)
  private readonly router = inject(Router)
  private readonly workbench = inject(WorkbenchEntryNavigation)
  private readonly body = viewChild.required<ElementRef<HTMLElement>>('body')
  readonly tabs = ['recent', 'announcements'] as const
  readonly tab = signal<(typeof this.tabs)[number]>('recent')
  readonly history = new NotificationPager<Announcement>(async (offset) => {
    const { items, total } = await this.service.history(offset, PAGE_SIZE)
    const nextOffset = offset + items.length
    return { items, total, nextOffset: nextOffset < total ? nextOffset : null }
  })
  readonly inbox = new NotificationPager<UserNotification>(async (offset) => {
    const { items, nextOffset, hasMore } = await this.service.notifications(offset, PAGE_SIZE)
    return { items, nextOffset: hasMore ? nextOffset : null }
  })
  readonly pager = computed(() => (this.tab() === 'recent' ? this.inbox : this.history))
  readonly notifications = this.inbox.items
  readonly expanded = linkedSignal<UserNotification[], ExpandedOutput | null>({
    source: this.notifications,
    computation: (rows, previous) => {
      const expanded = previous?.value
      return expanded && rows.some((row) => row.id === expanded.id) ? expanded : null
    }
  })
  readonly pending = computed(() =>
    this.notifications().filter((item) => item.kind === 'action.required' && item.presentation.state === 'pending')
  )
  readonly recent = computed(() =>
    this.notifications().filter((item) => !(item.kind === 'action.required' && item.presentation.state === 'pending'))
  )
  readonly loading = computed(() => this.pager().loading())
  readonly failed = computed(() => this.pager().failed())
  private readonly now = signal(Date.now())
  private clock?: ReturnType<typeof setInterval>
  notificationTime(value: string) {
    return formatDisplayTime(value, this.language.currentLang || undefined, this.now())
  }
  expired(value: string) {
    return Date.parse(value) <= Date.now()
  }
  private actionGeneration = 0
  private destroyed = false
  private historyDialog: { close(result?: string): void }
  private historyId: string | null = null
  constructor() {
    let snapshot = this.service.snapshot()
    effect(() => {
      const current = this.service.snapshot()
      if (snapshot === current) return
      snapshot = current
      untracked(() => void this.inbox.refresh())
      const id = this.historyId
      const dialog = this.historyDialog
      if (id)
        void this.service.announcement(id).catch(() => {
          if (this.historyDialog === dialog) dialog?.close('reset')
        })
    })
  }
  ngOnDestroy() {
    clearInterval(this.clock)
    this.destroyed = true
    this.actionGeneration++
    this.inbox.dispose()
    this.history.dispose()
    this.historyDialog?.close('reset')
  }
  ngOnInit() {
    this.clock = setInterval(() => this.now.set(Date.now()), 30000)
    void this.inbox.refresh()
    void this.history.refresh()
  }

  togglePreferences(preferences: OutputPreferencesComponent) {
    this.body().nativeElement.scrollTop = 0
    void preferences.toggle()
  }

  collapse() {
    this.actionGeneration++
    this.expanded.set(null)
  }

  selectTab(tab: (typeof this.tabs)[number]) {
    if (tab === this.tab()) return
    this.collapse()
    this.tab.set(tab)
  }

  changePage(direction: 'previous' | 'next' | 'retry') {
    const pager = this.pager()
    if (pager.navigating()) return
    this.collapse()
    this.body().nativeElement.scrollTop = 0
    void pager[direction]()
  }

  private beginAction(pager: NotificationPager<UserNotification> | NotificationPager<Announcement>, id: string) {
    const generation = ++this.actionGeneration
    const page = pager.pageOffsets()
    return () =>
      !this.destroyed &&
      generation === this.actionGeneration &&
      this.pager() === pager &&
      !pager.navigating() &&
      pager.pageOffsets() === page &&
      pager.items().some((row) => row.id === id)
  }

  async show(item: Announcement) {
    const isCurrent = this.beginAction(this.history, item.id)
    if (!isCurrent()) return
    try {
      const current = await this.service.announcement(item.id)
      if (!isCurrent()) return
      this.historyId = item.id
      const ref = this.dialog.open(AnnouncementDialogComponent, {
        data: current,
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog'
      })
      this.historyDialog = ref
      ref.closed.subscribe((result) => {
        if (ref !== this.historyDialog) return
        this.historyId = null
        this.historyDialog = null
        if (result !== 'reset' && !this.destroyed) this.service.dismiss(item.id)
      })
    } catch {
      if (isCurrent()) this.history.failed.set(true)
    }
  }

  async open(item: UserNotification, memberId?: string) {
    const isCurrent = this.beginAction(this.inbox, item.id)
    if (!isCurrent()) return
    try {
      const { items, notification } = await this.service.read(item.id)
      if (!isCurrent()) return
      if (item.kind === 'pipeline.event') {
        if (notification?.kind !== 'pipeline.event') throw new Error('PIPELINE_NOTIFICATION_UNAVAILABLE')
        if (notification.action) {
          if (
            !(await this.workbench.openConversation(notification.action, {
              organizationId: notification.presentation.workbench.organizationId,
              projectId: notification.source.projectId
            }))
          )
            throw new Error('PIPELINE_NOTIFICATION_UNAVAILABLE')
        } else if (!(await this.workbench.open(notification.presentation.workbench)))
          throw new Error('PIPELINE_NOTIFICATION_UNAVAILABLE')
        if (isCurrent()) this.ref.close()
        return
      }
      if (item.kind === 'action.required') {
        if (notification?.kind !== 'action.required') throw new Error('ACTION_NOTIFICATION_UNAVAILABLE')
        if (!(await this.workbench.open(notification.presentation.workbench)))
          throw new Error('ACTION_NOTIFICATION_UNAVAILABLE')
        if (isCurrent()) this.ref.close()
        return
      }
      if (item.kind === 'agent.output') this.expanded.set({ id: item.id, items: items ?? [] })
      const entry =
        item.kind === 'agent.output'
          ? memberId
            ? items?.find((entry) => entry.id === memberId)
            : items?.length === 1
              ? items[0]
              : null
          : null
      if (entry?.workbench) {
        if (!(await this.workbench.open(outputWorkbenchEntry(entry.workbench))))
          throw new Error('WORKBENCH_UNAVAILABLE')
        if (isCurrent()) this.ref.close()
        return
      }
      const action = item.kind === 'agent.output' ? entry?.action : item.action
      if (action) {
        await openConversation(this.router, action)
        if (isCurrent()) this.ref.close()
      } else {
        this.notifications.update((rows) =>
          rows.map((r) => (r.id === item.id ? { ...r, readAt: new Date().toISOString() } : r))
        )
      }
    } catch {
      if (!isCurrent()) return
      this.expanded.set(null)
      this.inbox.failed.set(true)
    }
  }
}

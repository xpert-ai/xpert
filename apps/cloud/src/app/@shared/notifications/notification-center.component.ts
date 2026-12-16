import { Dialog, DialogRef } from '@angular/cdk/dialog'
import { Component, computed, effect, inject, OnDestroy, OnInit, signal, untracked } from '@angular/core'
import { Router } from '@angular/router'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { Announcement, UserNotification } from '@xpert-ai/contracts'
import {
  XpDialogFrameImports,
  XpI18nPipe,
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
import { outputWorkbenchEntry } from '@xpert-ai/contracts'
import { formatDisplayTime } from '../../../../../../libs/utils/date-time'

@Component({
  standalone: true,
  selector: 'xp-notification-center',
  imports: [
    OutputPreferencesComponent,
    XpI18nPipe,
    TranslateModule,
    ...XpDialogFrameImports,
    ZardButtonComponent,
    ZardIconComponent,
    ZardAlertComponent,
    ZardEmptyComponent,
    ...ZardTooltipImports
  ],
  template: `<section xpDialogLayout="standard" class="w-[min(640px,calc(100vw-32px))] max-h-[85dvh]">
    <header xpDialogHeader>
      <div class="flex items-center gap-2">
        <span class="relative size-5 shrink-0" role="status">
          <z-icon
            zType="huge-bell"
            aria-hidden="true"
            class="absolute inset-0 size-5 transition-opacity duration-200 ease-in-out motion-reduce:transition-none"
            [class]="loading() ? 'opacity-0 delay-150' : 'opacity-100'"
          />
          <z-icon
            zType="huge-loader"
            aria-hidden="true"
            class="absolute inset-0 size-5 animate-spin transition-opacity duration-200 ease-in-out motion-reduce:animate-none motion-reduce:transition-none"
            [class]="loading() ? 'opacity-100 delay-150' : 'opacity-0'"
          />
          <span class="sr-only">{{ loading() ? ('XP.Notifications.Loading' | translate) : '' }}</span>
        </span>
        <h2 xpDialogHeading>{{ 'XP.Notifications.Title' | translate }}</h2>
      </div>
      <p xpDialogDescription>{{ 'XP.Notifications.HistoryHint' | translate }}</p>
      <button
        xpDialogCloseButton
        z-button
        zType="ghost"
        zSize="icon"
        (click)="ref.close()"
        [attr.aria-label]="'XP.ACTIONS.Close' | translate"
      >
        <z-icon zType="huge-close" />
      </button>
    </header>
    <div xpDialogBody class="space-y-4" [attr.aria-busy]="loading()">
      <xp-output-preferences />
      @if (failed()) {
        <z-alert zType="destructive" [zDescription]="'XP.Notifications.LoadFailed' | translate" />
        <button z-button (click)="load()">{{ 'XP.Notifications.Retry' | translate }}</button>
      }
      @if (pending().length) {
        <h3 class="font-semibold">{{ 'XP.Notifications.PendingActions' | translate }}</h3>
        @for (item of pending(); track item.id) {
          @let time = notificationTime(item.createdAt);
          @if (item.kind === 'action.required') {
            <article class="space-y-2 rounded-lg border p-3">
              <p class="truncate font-medium" [zTooltip]="item.presentation.title" tabindex="0">
                {{ item.presentation.title }}
              </p>
              <p class="flex items-center gap-1.5 text-sm font-medium text-warning">
                <z-icon zType="huge-clock" zSize="sm" aria-hidden="true" />
                {{ 'XP.Notifications.AwaitingDecision' | translate }}
              </p>
              <div class="flex flex-wrap items-center justify-between gap-2">
                <button z-button (click)="open(item)">{{ 'XP.Notifications.ViewAndAct' | translate }}</button>
                <time
                  [attr.datetime]="item.createdAt"
                  [zTooltip]="time.exact"
                  tabindex="0"
                  class="ms-auto whitespace-nowrap text-xs text-muted-foreground"
                >
                  {{ time.relative }}
                </time>
              </div>
            </article>
          }
        }
      }
      <h3 class="font-semibold">{{ 'XP.Notifications.Announcements' | translate }}</h3>
      @for (item of announcements(); track item.id) {
        <button z-button zType="ghost" class="w-full justify-start" (click)="show(item)">
          <span class="min-w-0 flex-1 truncate text-start" [zTooltip]="item.title">{{ item.title }}</span>
          @if (item.expiresAt && expired(item.expiresAt)) {
            <span class="shrink-0">{{ 'XP.Notifications.Expired' | translate }}</span>
          }
        </button>
      }
      @if (moreAnnouncements()) {
        <button z-button zType="secondary" (click)="loadAnnouncements()">
          {{ 'XP.Notifications.More' | translate }}
        </button>
      }
      <h3 class="font-semibold">{{ 'XP.Notifications.Results' | translate }}</h3>
      @for (item of recent(); track item.id) {
        @let time = notificationTime(item.createdAt);
        @let title =
          item.kind === 'action.required' || item.kind === 'pipeline.event'
            ? item.presentation.title
            : item.kind === 'agent.output'
              ? item.titles.join(' · ')
              : ('XP.Notifications.TaskCompleted' | translate);
        <button
          z-button
          zType="ghost"
          class="w-full justify-start"
          [class.font-semibold]="!item.readAt"
          (click)="open(item)"
        >
          <span class="min-w-0 flex-1 truncate text-start" [zTooltip]="title">{{ title }}</span>
          @if (item.kind === 'action.required') {
            ·
            <span
              class="inline-flex shrink-0 items-center gap-1.5 font-medium"
              [class]="item.presentation.state === 'handled' ? 'text-success' : 'text-muted-foreground'"
            >
              <z-icon
                [zType]="item.presentation.state === 'handled' ? 'huge-check-circle' : 'huge-archive'"
                zSize="sm"
                aria-hidden="true"
              />
              {{
                (item.presentation.state === 'handled' ? 'XP.Notifications.Handled' : 'XP.Notifications.Closed')
                  | translate
              }}
            </span>
            @if (item.presentation.state !== 'pending' && item.resolvedAt) {
              @let resolvedTime = notificationTime(item.resolvedAt);
              <time
                class="shrink-0 text-xs text-muted-foreground"
                [attr.datetime]="item.resolvedAt"
                [zTooltip]="resolvedTime.exact"
                tabindex="0"
              >
                {{ resolvedTime.relative }}
              </time>
            }
          }
          ·
          <time class="shrink-0" [attr.datetime]="item.createdAt" [zTooltip]="time.exact" tabindex="0">
            {{ time.relative }}
          </time>
        </button>
        @if (expanded()?.id === item.id) {
          <ul>
            @for (entry of expanded()?.items; track entry.id) {
              <li>
                @if (entry.action || entry.workbench) {
                  <button z-button zType="link" (click)="open(item, entry.id)">{{ entry.title }}</button>
                } @else {
                  {{ entry.title }}
                }
                @if (entry.fields?.length) {
                  <dl>
                    @for (field of entry.fields; track $index) {
                      <dt>{{ field.label | i18n }}</dt>
                      <dd class="whitespace-pre-wrap">{{ field.value }}</dd>
                    }
                  </dl>
                }
              </li>
            }
          </ul>
        }
      }
      @if (moreNotifications()) {
        <button z-button zType="secondary" (click)="loadNotifications()">
          {{ 'XP.Notifications.More' | translate }}
        </button>
      }
      @if (!loading() && !announcements().length && !notifications().length && !failed()) {
        <z-empty zIcon="huge-bell" [zTitle]="'XP.Notifications.Empty' | translate" />
      }
    </div>
  </section>`
})
export class NotificationCenterComponent implements OnInit, OnDestroy {
  readonly ref = inject(DialogRef)
  private readonly service = inject(UserNotificationsService)
  private readonly dialog = inject(Dialog)
  readonly language = inject(TranslateService)
  private readonly router = inject(Router)
  private readonly workbench = inject(WorkbenchEntryNavigation)
  readonly announcements = signal<Announcement[]>([])
  readonly notifications = signal<UserNotification[]>([])
  readonly pending = computed(() =>
    this.notifications().filter((item) => item.kind === 'action.required' && item.presentation.state === 'pending')
  )
  readonly recent = computed(() =>
    this.notifications().filter((item) => !(item.kind === 'action.required' && item.presentation.state === 'pending'))
  )
  readonly moreAnnouncements = signal(false)
  readonly moreNotifications = signal(false)
  private readonly loadingAnnouncements = signal(false)
  private readonly loadingNotifications = signal(false)
  readonly loading = computed(() => this.loadingAnnouncements() || this.loadingNotifications())
  readonly failed = signal(false)
  private readonly now = signal(Date.now())
  private clock?: ReturnType<typeof setInterval>
  notificationTime(value: string) {
    return formatDisplayTime(value, this.language.currentLang || undefined, this.now())
  }
  expired(value: string) {
    return Date.parse(value) <= Date.now()
  }
  private announcementOffset = 0
  private offset = 0
  private destroyed = false
  private historyDialog: { close(result?: string): void }
  private historyId: string | null = null
  constructor() {
    effect(() => {
      this.service.snapshot()
      untracked(() => {
        if (this.offset) void this.refreshNotifications()
      })
      const id = this.historyId
      if (id)
        void this.service.announcement(id).catch(() => {
          if (this.historyId === id) this.historyDialog?.close('reset')
        })
    })
  }
  ngOnDestroy() {
    clearInterval(this.clock)
    this.destroyed = true
    this.historyDialog?.close('reset')
  }
  ngOnInit() {
    this.clock = setInterval(() => this.now.set(Date.now()), 30000)
    void this.load()
  }
  async load() {
    this.failed.set(false)
    try {
      await Promise.all([this.loadAnnouncements(), this.loadNotifications()])
    } catch {
      this.failed.set(true)
    }
  }
  async loadAnnouncements() {
    if (this.loadingAnnouncements()) return
    this.loadingAnnouncements.set(true)
    try {
      const data = await this.service.history(this.announcementOffset)
      this.announcementOffset += data.items.length
      this.announcements.update((items) => [
        ...new Map([...items, ...data.items].map((item) => [item.id, item])).values()
      ])
      this.moreAnnouncements.set(this.announcementOffset < data.total)
    } catch {
      this.failed.set(true)
    } finally {
      this.loadingAnnouncements.set(false)
    }
  }
  async loadNotifications() {
    if (this.loadingNotifications()) return
    this.loadingNotifications.set(true)
    try {
      const data = await this.service.notifications(this.offset)
      this.offset = data.nextOffset
      this.notifications.update((items) => [
        ...new Map([...items, ...data.items].map((item) => [item.id, item])).values()
      ])
      this.moreNotifications.set(data.hasMore)
    } catch {
      this.failed.set(true)
    } finally {
      this.loadingNotifications.set(false)
    }
  }
  private async refreshNotifications() {
    if (this.loadingNotifications() || this.destroyed) return
    this.loadingNotifications.set(true)
    try {
      const items: UserNotification[] = []
      let offset = 0
      let hasMore = false
      do {
        const page = await this.service.notifications(offset)
        items.push(...page.items)
        if (page.nextOffset <= offset) break
        offset = page.nextOffset
        hasMore = page.hasMore
      } while (hasMore && offset < this.offset)
      if (!this.destroyed) {
        this.notifications.set(items)
        this.offset = offset
        this.moreNotifications.set(hasMore)
      }
    } catch {
      this.failed.set(true)
    } finally {
      this.loadingNotifications.set(false)
    }
  }
  async show(item: Announcement) {
    try {
      const current = await this.service.announcement(item.id)
      if (this.destroyed) return
      this.historyId = item.id
      const ref = this.dialog.open(AnnouncementDialogComponent, {
        data: current,
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog'
      })
      this.historyDialog = ref
      ref.closed.subscribe((result) => {
        this.historyId = null
        if (result !== 'reset' && !this.destroyed) this.service.dismiss(item.id)
      })
    } catch {
      if (!this.destroyed) this.failed.set(true)
    }
  }
  readonly expanded = signal<{
    id: string
    items: NonNullable<Awaited<ReturnType<UserNotificationsService['read']>>['items']>
  } | null>(null)
  async open(item: UserNotification, memberId?: string) {
    try {
      const { items, notification } = await this.service.read(item.id)
      if (this.destroyed) return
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
        this.ref.close()
        return
      }
      if (item.kind === 'action.required') {
        if (notification?.kind !== 'action.required') throw new Error('ACTION_NOTIFICATION_UNAVAILABLE')
        if (!(await this.workbench.open(notification.presentation.workbench)))
          throw new Error('ACTION_NOTIFICATION_UNAVAILABLE')
        this.ref.close()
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
        this.ref.close()
        return
      }
      const action = item.kind === 'agent.output' ? entry?.action : item.action
      if (action) {
        this.ref.close()
        await openConversation(this.router, action)
      } else {
        this.notifications.update((rows) =>
          rows.map((r) => (r.id === item.id ? { ...r, readAt: new Date().toISOString() } : r))
        )
      }
    } catch {
      this.expanded.set(null)
      this.failed.set(true)
    }
  }
}

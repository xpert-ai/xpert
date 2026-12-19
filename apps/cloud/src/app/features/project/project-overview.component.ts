import { ProjectPipelineSummaryComponent } from './project-pipeline-summary.component'
import { Component, computed, inject } from '@angular/core'
import { RouterLink } from '@angular/router'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { ZardIconComponent } from '@xpert-ai/headless-ui'
import { EmojiAvatarComponent } from '@cloud/app/@shared/avatar'
import { XpertProjectShellComponent } from './project-shell.component'
import { XpertProjectFacade } from './project.facade'

@Component({
  standalone: true,
  selector: 'xp-project-overview',
  imports: [TranslateModule, RouterLink, ZardIconComponent, EmojiAvatarComponent, ProjectPipelineSummaryComponent],
  host: { class: 'block min-w-0 @container' },
  template: `
    @let project = facade.project();
    <section class="space-y-7 p-4 @min-[40rem]:p-6">
      <div>
        <h2 class="text-xl font-semibold">{{ 'XP.XProject.OverviewPage.Title' | translate }}</h2>
        <p class="mt-2 max-w-3xl whitespace-pre-wrap break-words text-base leading-6 text-muted-foreground">
          {{ project?.description || ('XP.XProject.OverviewPage.Description' | translate) }}
        </p>
      </div>

      <div class="grid grid-cols-2 gap-3 @min-[46rem]:grid-cols-4">
        @for (metric of metrics(); track metric.label) {
          <div class="min-w-0 rounded-3xl border p-3 @min-[40rem]:p-4" [class]="metric.border">
            <div class="flex items-center justify-between gap-1 text-sm text-foreground/80 @min-[55rem]:text-base">
              <span class="min-w-0 break-words">{{ metric.label | translate }}</span>
              <span class="-my-1 flex size-7 shrink-0 items-center justify-center rounded-full" [class]="metric.tone">
                <z-icon [zType]="metric.icon" class="size-4" aria-hidden="true" />
              </span>
            </div>
            <p class="mt-3 text-3xl font-semibold tabular-nums">{{ metric.value ?? '—' }}</p>
            @if (metric.error) {
              <p role="alert" class="mt-1 break-words text-xs text-destructive">{{ metric.error }}</p>
            }
            @if (metric.path) {
              @let enabled = shell.canOpen(metric.path);
              <a
                class="mt-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-ring"
                [routerLink]="enabled ? shell.tabLink(metric.path) : null"
                [attr.aria-disabled]="enabled ? null : true"
                [attr.role]="enabled ? null : 'link'"
                [attr.title]="enabled ? null : ('ProjectShare.ReadOnlyHint' | translate)"
                [class]="enabled ? '' : 'cursor-not-allowed opacity-55'"
                queryParamsHandling="preserve"
                [attr.aria-label]="
                  (metric.label | translate) + ' · ' + ('XP.XProject.OverviewPage.Details' | translate)
                "
              >
                {{ 'XP.XProject.OverviewPage.Details' | translate }}
                <z-icon zType="huge-arrow-up-right" class="size-3" aria-hidden="true" />
              </a>
            }
          </div>
        }
      </div>

      @if (project?.id && !facade.projectLoading() && shell.canOpen('pipelines')) {
        <xp-project-pipeline-summary [projectId]="project!.id!" />
      }

      <section>
        <div class="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h3 class="font-semibold">{{ 'XP.XProject.ProjectExperts' | translate }}</h3>
          @if (shell.canUseAssistant()) {
            <span class="text-sm text-muted-foreground">{{ 'XP.XProject.OverviewPage.ExpertHint' | translate }}</span>
          }
        </div>
        <div class="grid gap-3 @min-[42rem]:grid-cols-2">
          @for (expert of project?.xperts; track expert.id) {
            <button
              type="button"
              class="flex min-w-0 items-center gap-3 rounded-3xl border border-border p-4 text-left transition-colors enabled:hover:bg-muted focus-visible:outline-ring disabled:opacity-60"
              [disabled]="!shell.canUseAssistant() || facade.projectLoading()"
              [attr.title]="!shell.canUseAssistant() ? ('ProjectShare.ReadOnlyHint' | translate) : null"
              [class.cursor-not-allowed]="!shell.canUseAssistant()"
              (click)="shell.chatWithExpert(expert.id)"
            >
              <emoji-avatar
                [avatar]="expert.avatar"
                [fallbackLabel]="expert.title || expert.name"
                xs
                class="size-9 shrink-0 overflow-hidden rounded-full"
              />
              <span class="min-w-0 flex-1">
                <span class="block truncate font-medium">{{ expert.title || expert.name }}</span>
                <span class="mt-1 block truncate text-sm text-muted-foreground">
                  {{
                    expert.description ||
                      (!shell.canUseAssistant() ? '' : ('XP.XProject.OverviewPage.StartChat' | translate))
                  }}
                </span>
              </span>
              @if (shell.canUseAssistant()) {
                <z-icon zType="huge-message" class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              }
            </button>
          } @empty {
            <p class="text-sm text-muted-foreground">{{ 'XP.XProject.NoProjectExperts' | translate }}</p>
          }
        </div>
      </section>

      <section>
        <div class="mb-3 flex items-center justify-between">
          <h3 class="font-semibold">{{ 'XP.XProject.RecentActivity' | translate }}</h3>
          <z-icon zType="huge-activity" class="size-4 text-muted-foreground" aria-hidden="true" />
        </div>
        <div class="divide-y divide-border rounded-3xl border border-border px-4">
          @for (activity of facade.activities(); track activity.id) {
            <div class="flex items-start gap-4 py-3">
              <span class="min-w-0 flex-1 break-words">{{ activity.summary }}</span>
              <time class="shrink-0 text-sm text-muted-foreground" [attr.datetime]="activity.createdAt">
                {{ dateLabel(activity.createdAt) }}
              </time>
            </div>
          } @empty {
            <p class="py-3 text-sm text-muted-foreground">{{ 'XP.XProject.NoActivity' | translate }}</p>
          }
        </div>
      </section>
      @if (inProgress().length) {
        <section>
          <div class="mb-3 flex items-center justify-between">
            <h3 class="font-semibold">{{ 'XP.XProject.InProgress' | translate }}</h3>
            <a
              class="text-sm text-muted-foreground hover:text-foreground focus-visible:outline-ring"
              [routerLink]="shell.canOpen('timeline') ? shell.tabLink('timeline') : null"
              queryParamsHandling="preserve"
              >{{ 'XP.XProject.OpenTasks' | translate }}</a
            >
          </div>
          <div class="divide-y divide-border rounded-3xl border border-border px-4">
            @for (task of inProgress(); track task.id) {
              <div class="flex items-center justify-between gap-3 py-3">
                <span class="truncate">{{ task.title || task.name }}</span>
                <span class="shrink-0 rounded-full bg-muted px-2 py-1 text-xs">
                  {{ task.priority || ('XP.XProject.PriorityMedium' | translate) }}
                </span>
              </div>
            }
          </div>
        </section>
      }
    </section>
  `
})
export class XpertProjectOverviewComponent {
  readonly facade = inject(XpertProjectFacade)
  readonly shell = inject(XpertProjectShellComponent)
  readonly inProgress = computed(() =>
    this.facade
      .tasks()
      .filter((task) => task.status === 'in_progress')
      .slice(0, 6)
  )
  readonly #translate = inject(TranslateService)
  readonly metrics = computed(() => [
    {
      label: 'XP.XProject.Tasks',
      value: this.facade.taskTotal(),
      path: 'timeline',
      icon: 'huge-check-square',
      border: 'border-primary/20',
      tone: 'bg-primary/10 text-primary'
    },
    {
      label: 'XP.XProject.ProjectExperts',
      value: this.facade.project()?.xperts?.length ?? 0,
      icon: 'huge-users',
      border: 'border-primary/20',
      tone: 'bg-primary/10 text-primary'
    },
    {
      label: 'XP.XProject.ProjectConversations',
      value: this.shell.canOpen('tasks') ? this.facade.conversationsTotal() : null,
      path: 'tasks',
      error: this.shell.canOpen('tasks') ? this.facade.conversationsError() : null,
      icon: 'huge-message',
      border: 'border-chart-2/20',
      tone: 'bg-chart-2/10 text-chart-2'
    },
    {
      label: 'XP.XProject.Automations',
      value: this.facade.automationTotal(),
      icon: 'huge-activity',
      border: 'border-chart-5/20',
      tone: 'bg-chart-5/10 text-chart-5'
    }
  ])

  dateLabel(value?: Date | string) {
    if (!value) return '—'
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return '—'
    return date.toLocaleDateString(this.#translate.currentLang || undefined, { month: 'short', day: 'numeric' })
  }
}

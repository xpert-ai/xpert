import { Component, effect, inject, input, signal } from '@angular/core'
import { RouterLink } from '@angular/router'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { ZardButtonComponent, ZardIconComponent, ZardProgressBarComponent } from '@xpert-ai/headless-ui'
import { XpertProjectApiService, type ProjectCycleSummary } from './project-api.service'

@Component({
  standalone: true,
  host: { class: 'block empty:hidden' },
  selector: 'xp-project-pipeline-summary',
  imports: [TranslateModule, RouterLink, ZardIconComponent, ZardButtonComponent, ZardProgressBarComponent],
  template: `
    @if (summary(); as data) {
      @if (data.total) {
        <section class="rounded-xl border p-4 @min-[40rem]:p-5" aria-labelledby="pipeline-summary-heading">
          <div class="mb-5 flex flex-wrap items-center justify-between gap-2">
            <h3 id="pipeline-summary-heading" class="inline-flex items-center gap-2 font-semibold">
              <z-icon zType="huge-activity" class="size-5 text-primary" aria-hidden="true" />
              {{ 'XP.XProject.OverviewPage.PipelineSummary' | translate }}
            </h3>
            <a
              z-button
              zType="link"
              zSize="sm"
              class="h-auto gap-1 px-0 text-sm"
              [routerLink]="['/project', projectId(), 'pipelines']"
              [queryParams]="{ pipelineInstanceId: data.latestInstanceId, pipelineRoundId: null, pipelineNodeId: null }"
              queryParamsHandling="merge"
            >
              {{ 'XP.XProject.OverviewPage.PipelineLink' | translate }}
              <z-icon zType="huge-arrow-up-right" class="size-4" aria-hidden="true" />
            </a>
          </div>
          <div
            class="grid grid-cols-2 gap-5 tabular-nums @min-[50rem]:grid-cols-4 @min-[50rem]:divide-x @min-[50rem]:gap-0"
          >
            <div class="min-w-0 @min-[50rem]:pr-5">
              <p class="text-sm text-muted-foreground">{{ 'XP.XProject.OverviewPage.PipelineDone' | translate }}</p>
              <div class="mt-1 flex flex-wrap items-baseline justify-between gap-1">
                <strong class="text-xl font-semibold">{{ data.completed }} / {{ data.total }}</strong>
                <span class="text-sm font-medium text-success">{{ rate(data) }}%</span>
              </div>
              <div class="mt-2">
                <z-progress-bar
                  [progress]="rate(data)"
                  class="h-1.5 overflow-hidden rounded-sm bg-muted"
                  barClass="rounded-sm bg-success"
                  aria-hidden="true"
                />
              </div>
            </div>
            <div class="min-w-0 @min-[50rem]:px-5">
              <p class="text-sm text-muted-foreground">{{ 'XP.XProject.OverviewPage.PipelineWaiting' | translate }}</p>
              <p class="mt-1 text-xl font-semibold" [class]="data.waiting ? 'text-warning' : ''">{{ data.waiting }}</p>
            </div>
            <div class="min-w-0 @min-[50rem]:px-5">
              <p class="text-sm text-muted-foreground">{{ 'XP.XProject.OverviewPage.PipelineMean' | translate }}</p>
              <p class="mt-1 text-xl font-semibold">{{ duration(data.meanMs, true) }}</p>
              <p class="mt-1 text-xs text-muted-foreground">
                {{ 'XP.XProject.OverviewPage.PipelineSamples' | translate: { count: data.samples } }}
              </p>
            </div>
            <div class="min-w-0 @min-[50rem]:pl-5">
              <p class="text-sm text-muted-foreground">{{ 'XP.XProject.OverviewPage.PipelineLatest' | translate }}</p>
              <p class="mt-1 text-xl font-semibold text-primary">{{ duration(data.latestMs) }}</p>
            </div>
          </div>
        </section>
      }
    } @else if (failed()) {
      <p class="flex items-center gap-2 text-sm text-muted-foreground" role="status">
        {{ 'XP.XProject.OverviewPage.PipelineError' | translate }}
        <button z-button zSize="sm" zType="link" class="h-auto px-0" type="button" (click)="retry()">
          {{ 'XP.XProject.OverviewPage.Refresh' | translate }}
        </button>
      </p>
    }
  `
})
export class ProjectPipelineSummaryComponent {
  readonly projectId = input.required<string>()
  readonly summary = signal<ProjectCycleSummary | null>(null)
  readonly failed = signal(false)
  readonly #refresh = signal(0)
  readonly #api = inject(XpertProjectApiService)
  readonly #translate = inject(TranslateService)
  constructor() {
    effect((cleanup) => {
      this.#refresh()
      this.summary.set(null)
      this.failed.set(false)
      const sub = this.#api.pipelineOverview(this.projectId()).subscribe({
        next: (data) => this.summary.set(data),
        error: () => this.failed.set(true)
      })
      cleanup(() => sub.unsubscribe())
    })
  }
  retry() {
    this.#refresh.update((n) => n + 1)
  }
  rate(data: ProjectCycleSummary) {
    return data.total ? Math.round((data.completed / data.total) * 1000) / 10 : 0
  }
  duration(ms: number | null, rounded = false) {
    if (ms == null || !Number.isFinite(ms) || ms < 0) return '—'
    const tenths = rounded ? Math.round(ms / 1000) * 10 : Math.round(ms / 100)
    const unit = (n: number, unit: 'minute' | 'second') =>
      new Intl.NumberFormat(this.#translate.currentLang || undefined, {
        style: 'unit',
        unit,
        unitDisplay: 'short',
        maximumFractionDigits: 1
      }).format(n)
    return [tenths >= 600 ? unit(Math.floor(tenths / 600), 'minute') : '', unit((tenths % 600) / 10, 'second')]
      .filter(Boolean)
      .join(' ')
  }
}

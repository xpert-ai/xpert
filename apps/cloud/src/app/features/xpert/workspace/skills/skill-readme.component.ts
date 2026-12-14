import { Clipboard } from '@angular/cdk/clipboard'
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core'
import { rxResource } from '@angular/core/rxjs-interop'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { XpSpinComponent, ZardButtonComponent, ZardIconComponent } from '@xpert-ai/headless-ui'
import { MarkdownModule } from 'ngx-markdown'
import { injectSkillPackageAPI, injectToastr, type ISkillPackage } from '../../../../@core'
import { readmeBody } from './skill-library'

@Component({
  selector: 'xp-skill-readme',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MarkdownModule, TranslateModule, XpSpinComponent, ZardIconComponent, ZardButtonComponent],
  host: { class: 'block min-w-0 break-words' },
  template: `
    @if (file.isLoading()) {
      <xp-spin class="flex h-28 items-center justify-center" />
    } @else {
      @if (file.error()) {
        <div class="mb-4 flex flex-wrap items-center gap-2 text-sm text-muted-foreground" role="status">
          {{ 'XP.Skill.ReadmeUnavailable' | translate }}
          <button z-button zType="outline" zSize="sm" type="button" (click)="file.reload()">
            {{ 'XP.ACTIONS.Retry' | translate }}
          </button>
        </div>
      }
      @if (body(); as text) {
        <markdown
          class="xp-copilot-markdown block overflow-x-auto max-sm:[&_h1]:text-xl! max-sm:[&_h1]:font-semibold max-sm:[&_h2]:text-lg!"
          [data]="text"
        />
      } @else {
        <h3 class="mb-3 text-base font-semibold">{{ 'XP.Skill.SkillDescription' | translate }}</h3>
        <p class="text-sm leading-6 text-muted-foreground">{{ summary() }}</p>
      }
      @for (example of examples(); track $index) {
        <section class="mt-5 rounded-xl bg-text-accent/5 p-4">
          <header class="mb-2 flex items-center gap-2 text-sm font-semibold">
            <z-icon zType="huge-sparkles" class="text-text-accent" />
            {{ 'XP.Skill.UsageExample' | translate }}
            <button
              type="button"
              class="ml-auto"
              z-button
              zType="ghost"
              zSize="icon-sm"
              [attr.aria-label]="'XP.Skill.CopyExample' | translate"
              (click)="copyExample(example.user)"
            >
              <z-icon zType="huge-copy" />
            </button>
          </header>
          <p class="whitespace-pre-wrap text-sm leading-6">{{ example.user }}</p>
        </section>
      }
    }
  `
})
export class SkillReadmeComponent {
  readonly workspaceId = input.required<string>()
  readonly skill = input.required<ISkillPackage>()
  readonly summary = input.required<string>()
  readonly #translate = inject(TranslateService)
  readonly #api = injectSkillPackageAPI()
  readonly #clipboard = inject(Clipboard)
  readonly #toastr = injectToastr()

  readonly file = rxResource({
    params: () => {
      const id = this.skill().id
      return id && this.workspaceId() ? { workspaceId: this.workspaceId(), id } : undefined
    },
    stream: ({ params }) => this.#api.getFile(params.workspaceId, params.id, 'SKILL.md')
  })
  readonly body = computed(() => (this.file.hasValue() ? readmeBody(this.file.value().contents) : ''))
  readonly examples = computed(() =>
    (this.skill().instructions?.examples ?? []).filter(
      (example) => example.user?.trim() && !this.body().includes(example.user)
    )
  )

  copyExample(text: string) {
    if (this.#clipboard.copy(text)) this.#toastr.success(this.#translate.instant('XP.KEY_WORDS.Copied'))
    else this.#toastr.danger(this.#translate.instant('XP.Skill.CopyExampleFailed'))
  }
}

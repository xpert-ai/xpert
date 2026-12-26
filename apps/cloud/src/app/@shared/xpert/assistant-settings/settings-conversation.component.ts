import { DragDropModule, CdkDragDrop } from '@angular/cdk/drag-drop'
import { ChangeDetectionStrategy, Component, inject } from '@angular/core'
import { ReactiveFormsModule } from '@angular/forms'
import { createOpenerQuestionForm } from './xpert-settings.form'
import { TranslateModule } from '@ngx-translate/core'
import { ZardIconComponent, ZardButtonComponent, ZardInputDirective } from '@xpert-ai/headless-ui'
import { CopilotPromptEditorComponent } from '@cloud/app/@shared/copilot'
import { SettingsFeatureComponent } from './settings-feature.component'
import { XpertSettingsEditor } from './xpert-settings.editor'

/**
 * @deprecated This Angular settings panel is legacy. Implement new Assistant settings in the React Workbench View
 * provided by AssistantSettingsViewProvider instead.
 */
@Component({
  selector: 'xp-settings-conversation',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ZardIconComponent,
    ReactiveFormsModule,
    TranslateModule,
    DragDropModule,
    ZardButtonComponent,
    ZardInputDirective,
    CopilotPromptEditorComponent,
    SettingsFeatureComponent
  ],
  template: `
    <xp-settings-feature
      titleKey="XP.XpertSettings.Opener"
      description="XP.XpertSettings.OpenerTip"
      [control]="form.opener.controls.enabled"
    >
      <label for="assistant-opener" class="block text-base font-medium">{{
        'XP.XpertSettings.WelcomeMessage' | translate
      }}</label>
      <textarea
        id="assistant-opener"
        z-input
        class="min-h-24 w-full resize-y"
        [formControl]="form.opener.controls.message"
      ></textarea>
      <div class="flex items-center justify-between">
        <h4 class="text-lg font-medium">{{ 'XP.XpertSettings.StarterQuestions' | translate }}</h4>
        <button z-button zType="outline" [zDisabled]="questions.length >= 10" (click)="addQuestion()">
          <z-icon zType="huge-add" class="inline-flex size-[1em] text-[length:inherit]" aria-hidden="true" />{{
            'XP.ACTIONS.Add' | translate
          }}
        </button>
      </div>
      <div
        cdkDropList
        [cdkDropListData]="questions.controls"
        (cdkDropListDropped)="dropQuestion($event)"
        class="space-y-2"
      >
        @for (question of questions.controls; track question; let index = $index) {
          <div cdkDrag class="flex items-center gap-2 bg-components-card-bg">
            <button
              type="button"
              cdkDragHandle
              class="cursor-grab p-1 text-text-tertiary"
              [attr.aria-label]="'XP.XpertSettings.ReorderQuestion' | translate"
            >
              <z-icon zType="huge-grip" class="inline-flex size-[1em] text-[length:inherit]" aria-hidden="true" />
            </button>
            <div class="min-w-0 flex-1 space-y-2">
              <input
                z-input
                class="w-full"
                [attr.aria-label]="('XP.XpertSettings.QuestionLabel' | translate) + ' ' + (index + 1)"
                [placeholder]="'XP.XpertSettings.QuestionLabel' | translate"
                [formControl]="question.controls.label"
              />
              <textarea
                z-input
                class="w-full resize-y"
                rows="2"
                [attr.aria-label]="('XP.XpertSettings.QuestionPrompt' | translate) + ' ' + (index + 1)"
                [placeholder]="'XP.XpertSettings.QuestionPrompt' | translate"
                [formControl]="question.controls.prompt"
              ></textarea>
            </div>
            <button
              type="button"
              class="rounded p-1 hover:bg-hover-bg disabled:opacity-30"
              [disabled]="$first"
              [attr.aria-label]="'XP.XpertSettings.MoveUp' | translate"
              (click)="moveQuestion(index, index - 1)"
            >
              <z-icon zType="huge-arrow-up" class="inline-flex size-[1em] text-[length:inherit]" aria-hidden="true" />
            </button>
            <button
              type="button"
              class="rounded p-1 hover:bg-hover-bg disabled:opacity-30"
              [disabled]="$last"
              [attr.aria-label]="'XP.XpertSettings.MoveDown' | translate"
              (click)="moveQuestion(index, index + 1)"
            >
              <z-icon zType="huge-arrow-down" class="inline-flex size-[1em] text-[length:inherit]" aria-hidden="true" />
            </button>
            <button
              type="button"
              class="rounded p-1 text-text-tertiary hover:text-text-destructive"
              [attr.aria-label]="'XP.ACTIONS.Delete' | translate"
              (click)="questions.removeAt(index)"
            >
              <z-icon zType="huge-trash" class="inline-flex size-[1em] text-[length:inherit]" aria-hidden="true" />
            </button>
          </div>
        }
      </div>
      <p class="text-sm text-text-tertiary">{{ 'XP.XpertSettings.QuestionsLimit' | translate }}</p>
    </xp-settings-feature>
    <xp-settings-feature
      titleKey="XP.XpertSettings.FrequentQuestions"
      description="XP.XpertSettings.FrequentQuestionsTip"
      [control]="form.frequentQuestions"
      [collapsible]="false"
    />
    <xp-settings-feature
      titleKey="XP.XpertSettings.Suggestion"
      description="XP.XpertSettings.SuggestionTip"
      [control]="form.suggestion.controls.enabled"
    >
      <div class="text-base font-medium">{{ 'XP.XpertSettings.Prompt' | translate }}</div>
      <copilot-prompt-editor
        role="system"
        initHeight="120"
        [prompt]="form.suggestion.controls.prompt.value"
        (promptChange)="editor.setText(form.suggestion.controls.prompt, $event)"
      />
    </xp-settings-feature>
    <xp-settings-feature
      titleKey="XP.XpertSettings.TitleGeneration"
      description="XP.XpertSettings.TitleGenerationTip"
      [control]="form.title.controls.enabled"
    >
      <div class="text-base font-medium">{{ 'XP.XpertSettings.Instruction' | translate }}</div>
      <copilot-prompt-editor
        role="system"
        initHeight="120"
        [prompt]="form.title.controls.instruction.value"
        (promptChange)="editor.setText(form.title.controls.instruction, $event)"
      />
    </xp-settings-feature>
  `
})
export class SettingsConversationComponent {
  readonly editor = inject(XpertSettingsEditor)
  readonly form = this.editor.form.controls.conversation.controls
  readonly questions = this.form.opener.controls.questions
  addQuestion() {
    if (this.questions.length < 10) this.questions.push(createOpenerQuestionForm())
  }
  dropQuestion(event: CdkDragDrop<ReturnType<typeof createOpenerQuestionForm>[]>) {
    this.moveQuestion(event.previousIndex, event.currentIndex)
  }
  moveQuestion(from: number, to: number) {
    if (from === to || to < 0 || to >= this.questions.length) return
    const control = this.questions.at(from)
    this.questions.removeAt(from, { emitEvent: false })
    this.questions.insert(to, control)
  }
}

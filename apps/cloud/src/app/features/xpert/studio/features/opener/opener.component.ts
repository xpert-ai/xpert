import { CdkDragDrop, DragDropModule, moveItemInArray, transferArrayItem } from '@angular/cdk/drag-drop'

import { Component, inject } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { toXpertOpenerPrompt, type TXpertOpenerQuestion } from '@xpert-ai/contracts'
import { ZardIconComponent, attrModel, OverlayAnimations } from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'
import { XpertStudioApiService } from '../../domain'
import { linkedXpertFeaturesModel } from '../types'

@Component({
  selector: 'xpert-studio-features-opener',
  standalone: true,
  imports: [ZardIconComponent, FormsModule, DragDropModule, TranslateModule],
  templateUrl: './opener.component.html',
  styleUrl: './opener.component.scss',
  animations: [...OverlayAnimations]
})
export class XpertStudioFeaturesOpenerComponent {
  readonly apiService = inject(XpertStudioApiService)

  readonly features = linkedXpertFeaturesModel(this.apiService)

  readonly opener = attrModel(this.features, 'opener')
  readonly message = attrModel(this.opener, 'message')
  readonly questions = attrModel(this.opener, 'questions')

  readonly questionPrompt = toXpertOpenerPrompt
  questionLabel(question: TXpertOpenerQuestion) {
    return typeof question === 'string' ? '' : question.label
  }

  addQuestion() {
    if (this.questions()?.length >= 10) return
    this.questions.update((questions) => {
      return [...(questions ?? []), '']
    })
  }

  removeQuestion(index: number) {
    this.questions.update((questions) => {
      questions.splice(index, 1)
      return [...questions]
    })
  }

  updateQuestion(index: number, field: 'label' | 'prompt', value: string) {
    this.questions.update((questions) => {
      questions = questions ?? []
      const current = questions[index]
      const next = { label: this.questionLabel(current), prompt: toXpertOpenerPrompt(current).prompt, [field]: value }
      questions[index] = next.label ? next : next.prompt
      return [...questions]
    })
  }

  drop(event: CdkDragDrop<TXpertOpenerQuestion[]>) {
    if (event.previousContainer === event.container) {
      this.questions.update((questions) => {
        questions = Array.from(questions ?? [])
        moveItemInArray(questions, event.previousIndex, event.currentIndex)
        return questions
      })
    } else {
      transferArrayItem(event.previousContainer.data, event.container.data, event.previousIndex, event.currentIndex)
    }
  }
}

import { CdkListboxModule } from '@angular/cdk/listbox'
import { CdkMenuModule } from '@angular/cdk/menu'

import { Component, computed, effect, inject, input, signal } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { FormsModule } from '@angular/forms'
import { ActivatedRoute, Router } from '@angular/router'
import { ZardIconComponent, linkedModel, myRxResource } from '@xpert-ai/headless-ui'
import { ContentLoaderModule } from '@ngneat/content-loader'
import { TranslateModule } from '@ngx-translate/core'
import { KnowledgeDocIdComponent } from 'apps/cloud/src/app/@shared/knowledge'
import { compact } from 'lodash-es'
import { BehaviorSubject, debounceTime, Subject } from 'rxjs'
import {
  DocumentTextParserConfig,
  getErrorMessage,
  IKnowledgeDocument,
  KBDocumentStatusEnum,
  KDocumentSourceType,
  KnowledgebaseService,
  KnowledgeDocumentService,
  ToastrService
} from '../../../../../../@core'
import { KnowledgebaseComponent } from '../../knowledgebase.component'
import { KnowledgeDocumentsComponent } from '../documents.component'
import { ZardButtonComponent, ZardProgressBarComponent, ZardTooltipImports } from '@xpert-ai/headless-ui'

@Component({
  standalone: true,
  selector: 'xp-knowledge-document-create-step-3',
  templateUrl: './step.component.html',
  styleUrls: ['./step.component.scss'],
  imports: [
    ZardIconComponent,
    FormsModule,
    TranslateModule,
    CdkMenuModule,
    CdkListboxModule,
    ContentLoaderModule,
    ZardButtonComponent,
    ZardProgressBarComponent,
    ...ZardTooltipImports,
    KnowledgeDocIdComponent
  ]
})
export class KnowledgeDocumentCreateStep3Component {
  eKDocumentSourceType = KDocumentSourceType

  readonly knowledgebaseAPI = inject(KnowledgebaseService)
  readonly knowledgeDocumentService = inject(KnowledgeDocumentService)
  readonly #toastr = inject(ToastrService)
  readonly #router = inject(Router)
  readonly #route = inject(ActivatedRoute)
  readonly kbComponent = inject(KnowledgebaseComponent)
  readonly documentsComponent = inject(KnowledgeDocumentsComponent)

  // Inputs
  readonly parserConfig = input<DocumentTextParserConfig>()
  readonly docs = input<IKnowledgeDocument[]>()
  readonly taskId = input<string>()

  readonly refresh$ = new BehaviorSubject<boolean>(true)

  readonly loading = signal(false)

  readonly knowledgebase = this.kbComponent.knowledgebase
  readonly workspaceId = computed(() => this.knowledgebase()?.workspaceId ?? '')

  readonly chunkModeStandard = computed(() => {
    return !this.parserConfig()?.chunkOverlap && !this.parserConfig()?.chunkSize && !this.parserConfig()?.delimiter
  })

  readonly knowledgebaseId = computed(() => this.knowledgebase()?.id)
  readonly #task = myRxResource({
    request: () => ({ knowledgebaseId: this.knowledgebaseId(), taskId: this.taskId() }),
    loader: ({ request }) => {
      return request.taskId
        ? this.knowledgebaseAPI.getTask(request.knowledgebaseId, request.taskId, { relations: ['documents'] })
        : null
    }
  })

  readonly documents = linkedModel({
    initialValue: null,
    compute: () => this.docs() || this.#task.value()?.documents || this.#task.value()?.context?.documents || [],
    update: (docs) => {}
  })

  // Waiting job
  readonly waited = computed(() => this.documents()?.some((_) => _.status === KBDocumentStatusEnum.WAITING))
  readonly running = computed(() =>
    this.documents()?.some((_) =>
      [
        KBDocumentStatusEnum.RUNNING,
        KBDocumentStatusEnum.TRANSFORMED,
        KBDocumentStatusEnum.SPLITTED,
        KBDocumentStatusEnum.UNDERSTOOD,
        KBDocumentStatusEnum.EMBEDDING
      ].includes(_.status)
    )
  )
  readonly cancel = computed(() => this.documents()?.some((_) => _.status === KBDocumentStatusEnum.CANCEL))
  readonly failed = computed(() => this.documents()?.some((doc) => doc.status === KBDocumentStatusEnum.ERROR))
  readonly delayRefresh$ = new Subject<boolean>()

  constructor() {
    effect(() => {
      if (this.#task.value() && !this.#task.value()?.documents?.length) {
        setTimeout(() => {
          this.#task.reload()
        }, 2000)
      }
    })

    effect(() => {
      if (
        this.documents()?.some((item) =>
          [
            KBDocumentStatusEnum.WAITING,
            KBDocumentStatusEnum.RUNNING,
            KBDocumentStatusEnum.TRANSFORMED,
            KBDocumentStatusEnum.SPLITTED,
            KBDocumentStatusEnum.UNDERSTOOD,
            KBDocumentStatusEnum.EMBEDDING
          ].includes(item.status)
        )
      ) {
        this.delayRefresh$.next(true)
      }
    })

    this.delayRefresh$.pipe(takeUntilDestroyed(), debounceTime(5000)).subscribe(() => this.refresh())
  }

  refresh() {
    this.knowledgeDocumentService
      .getStatus(
        compact(
          this.documents().map((item) =>
            [
              KBDocumentStatusEnum.WAITING,
              KBDocumentStatusEnum.RUNNING,
              KBDocumentStatusEnum.TRANSFORMED,
              KBDocumentStatusEnum.SPLITTED,
              KBDocumentStatusEnum.UNDERSTOOD,
              KBDocumentStatusEnum.EMBEDDING
            ].includes(item.status)
              ? item.id
              : null
          )
        )
      )
      .subscribe({
        next: (docs) => {
          this.documents.update((state) => {
            return state.map((item) => {
              const doc = docs.find((d) => d.id === item.id)
              return doc ? { ...item, ...doc } : item
            })
          })
        }
      })
  }

  stopJob() {
    const doc = this.documents().find((_) =>
      [
        KBDocumentStatusEnum.WAITING,
        KBDocumentStatusEnum.RUNNING,
        KBDocumentStatusEnum.TRANSFORMED,
        KBDocumentStatusEnum.SPLITTED,
        KBDocumentStatusEnum.UNDERSTOOD,
        KBDocumentStatusEnum.EMBEDDING
      ].includes(_.status)
    )
    if (doc) {
      this.documents.update((docs) => {
        return docs.map((_) => {
          if (_.jobId === doc.jobId) {
            return {
              ..._,
              status: KBDocumentStatusEnum.CANCEL,
              progress: 0
            }
          }
          return _
        })
      })
      this.knowledgeDocumentService.stopParsing(doc.id).subscribe({
        next: () => {},
        error: (err) => {
          this.#toastr.error(getErrorMessage(err))
        }
      })
    }
  }

  apply() {
    this.documentsComponent.refresh()
    this.#router.navigate(['..'], {
      relativeTo: this.#route,
      queryParams: { parentId: this.documentsComponent.parentId() }
    })
  }
}

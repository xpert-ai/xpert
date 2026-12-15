import {
  ZardIconComponent,
  ZardButtonComponent,
  XpDialogFrameImports,
  XpDialogActionGroupDirective,
  myRxResource,
  XpI18nPipe,
  ZardCheckboxComponent,
  ZardTooltipImports
} from '@xpert-ai/headless-ui'

import { CdkListboxModule } from '@angular/cdk/listbox'
import { CdkMenuModule } from '@angular/cdk/menu'

import { Component, computed, effect, inject, model, signal } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { ActivatedRoute, Router, RouterModule } from '@angular/router'
import { IconComponent } from '@cloud/app/@shared/avatar'
import { nonNullable } from '@xpert-ai/contracts'
import { ContentLoaderModule } from '@ngneat/content-loader'
import { TranslateModule } from '@ngx-translate/core'
import {
  KnowledgeChunkComponent,
  KnowledgeDocumentPreviewComponent,
  KnowledgeFilePreviewComponent,
  KnowledgeLocalFileComponent
} from 'apps/cloud/src/app/@shared/knowledge'
import {
  channelName,
  DocumentSourceProviderCategoryEnum,
  getErrorMessage,
  IKnowledgeDocument,
  injectHelpWebsite,
  KBDocumentStatusEnum,
  KDocumentSourceType,
  KnowledgebaseChannel,
  KnowledgebaseService,
  KnowledgeFileUploader,
  STATE_VARIABLE_HUMAN,
  ToastrService,
  XpertAgentService
} from '../../../../../../../@core'
import { KnowledgebaseComponent } from '../../../knowledgebase.component'
import { KnowledgeDocumentsComponent } from '../../documents.component'
import { KnowledgeDocumentPipelineComponent } from '../pipeline.component'
import { XpertParametersFormComponent } from '@cloud/app/@shared/xpert'
import { MarkdownModule } from 'ngx-markdown'

@Component({
  standalone: true,
  selector: 'xp-knowledge-document-pipeline-step-1',
  templateUrl: './step.component.html',
  styleUrls: ['./step.component.scss'],
  imports: [
    ZardIconComponent,
    FormsModule,
    TranslateModule,
    RouterModule,
    CdkMenuModule,
    CdkListboxModule,
    ...ZardTooltipImports,
    ContentLoaderModule,
    MarkdownModule,
    XpI18nPipe,
    ZardButtonComponent,
    ZardCheckboxComponent,
    IconComponent,
    KnowledgeFilePreviewComponent,
    KnowledgeLocalFileComponent,
    XpertParametersFormComponent,
    KnowledgeDocumentPreviewComponent,
    ...XpDialogFrameImports,
    XpDialogActionGroupDirective
  ]
})
export class KnowledgeDocumentPipelineStep1Component {
  eKDocumentSourceType = KDocumentSourceType
  eDocumentSourceProviderCategoryEnum = DocumentSourceProviderCategoryEnum

  readonly #toastr = inject(ToastrService)
  readonly #router = inject(Router)
  readonly #route = inject(ActivatedRoute)
  readonly agentAPI = inject(XpertAgentService)
  readonly knowledgebaseAPI = inject(KnowledgebaseService)
  readonly knowledgebaseComponent = inject(KnowledgebaseComponent)
  readonly documentsComponent = inject(KnowledgeDocumentsComponent)
  readonly pipelineComponent = inject(KnowledgeDocumentPipelineComponent)
  readonly website = injectHelpWebsite()

  readonly knowledgebase = this.knowledgebaseComponent.knowledgebase

  readonly parentId = this.pipelineComponent.parentId
  readonly knowledgebaseId = this.pipelineComponent.knowledgebaseId
  readonly pipeline = this.pipelineComponent.pipeline
  readonly sourceStrategies = this.pipelineComponent.sourceStrategies
  readonly strategies = this.pipelineComponent.strategies
  readonly sources = this.pipelineComponent.sources
  readonly selectedSource = this.pipelineComponent.selectedSource
  readonly integrationId = this.pipelineComponent.integrationId
  readonly integration = this.pipelineComponent.integration
  readonly integrations = this.pipelineComponent.integrations
  readonly selectedStrategy = this.pipelineComponent.selectedStrategy
  readonly providerCategory = this.pipelineComponent.providerCategory
  readonly selectedIntegration = this.pipelineComponent.selectedIntegration
  readonly taskId = this.pipelineComponent.taskId
  readonly documents = this.pipelineComponent.documents
  readonly files = this.pipelineComponent.files
  readonly documentIds = this.pipelineComponent.documentIds

  readonly sourceKey = computed(() => this.selectedSource()?.key)
  readonly parameters = computed(() => this.selectedSource()?.entity.parameters)
  readonly parameterValue = model<Record<string, unknown>>()

  // States
  readonly fileExtensions = computed(() =>
    this.selectedSource()
      ?.entity?.config?.fileExtensions?.filter(Boolean)
      .map((ext) => `.${ext}`)
  )

  // local files
  readonly createFileTask = myRxResource({
    request: () => ({
      knowledgebaseId: this.knowledgebaseId(),
      parentId: this.parentId(),
      files: this.files()
        .map((file) => file.document())
        .filter(nonNullable)
    }),
    loader: ({ request }) => {
      return request.files.length > 0
        ? this.knowledgebaseAPI.createTask(request.knowledgebaseId, {
            context: {
              documents: request.files.map((file) => ({
                ...file,
                status: KBDocumentStatusEnum.WAITING,
                parent: request.parentId ? ({ id: request.parentId } as IKnowledgeDocument) : null
              }))
            }
          })
        : null
    }
  })
  readonly selectedFile = model<KnowledgeFileUploader | null>(null)

  readonly canContinue = computed(() => {
    if (!this.selectedSource() || !this.taskId() || this.testing()) return false
    return (
      this.providerCategory() !== DocumentSourceProviderCategoryEnum.LocalFile ||
      (this.files().length > 0 &&
        this.files().every((file) => !!file.document()) &&
        this.createFileTask.status() === 'success')
    )
  })

  // Web Crawl
  readonly selectedDocument = model<Partial<IKnowledgeDocument> | null>(null)

  // Preview
  readonly testing = signal<boolean>(false)
  readonly error = signal<string>(null)

  constructor() {
    effect(() => {
      if (this.createFileTask.value()) {
        this.taskId.set(this.createFileTask.value().id)
        this.setSelection(this.createFileTask.value().context?.documents?.map((doc) => doc.id) ?? [])
      }
    })
  }

  closePreview() {
    this.selectedFile.set(null)
  }

  openIntegrations() {
    window.open('/settings/integration', '_blank')
  }

  nextStep() {
    if (!this.canContinue()) return
    this.pipelineComponent.nextStep()
  }

  runStep() {
    this.testing.set(true)
    this.error.set(null)
    this.agentAPI
      .test(this.pipeline().id, this.selectedSource().key, {
        [STATE_VARIABLE_HUMAN]: {
          input: `Hi there`
        },
        [KnowledgebaseChannel]: {
          knowledgebaseId: this.knowledgebase()?.id,
          task_id: this.taskId(),
          folder_id: this.parentId(),
          stage: 'preview'
        },
        [channelName(this.sourceKey())]: {
          ...(this.parameterValue() ?? {})
        }
      })
      .subscribe({
        next: (results) => {
          this.testing.set(false)
          this.taskId.set(results[KnowledgebaseChannel].task_id)
          const channel = channelName(this.selectedSource().key)
          this.setSelection(results[channel]?.documents?.map((doc) => doc.id) ?? [])
          this.pipelineComponent.reloadTasks()
        },
        error: (err) => {
          this.testing.set(false)
          this.error.set(getErrorMessage(err))
          this.#toastr.danger(getErrorMessage(err))
        }
      })
  }

  setSelection(ids: string[]) {
    this.documentIds.clear()
    this.documentIds.select(...ids)
  }
}

import { ChangeDetectorRef, Component, computed, DestroyRef, effect, inject, signal } from '@angular/core'
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop'
import { FormsModule, ReactiveFormsModule } from '@angular/forms'
import { ActivatedRoute, Router, RouterModule } from '@angular/router'
import { XpSelectComponent } from '@cloud/app/@shared/common'
import { I18nService } from '@cloud/app/@shared/i18n'
import { KnowledgeRetrievalSettingsComponent } from '@cloud/app/@shared/knowledge'
import { ZardIconComponent, attrModel, injectConfirm, linkedModel } from '@xpert-ai/headless-ui'
import { DisplayBehaviour } from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'
import {
  ZardFormImports,
  ZardInputDirective,
  ZardSwitchComponent,
  ZardToggleGroupComponent,
  ZardToggleGroupItemComponent,
  ZardTooltipImports
} from '@xpert-ai/headless-ui'
import { CopilotModelSelectComponent } from 'apps/cloud/src/app/@shared/copilot'
import { filter, finalize, firstValueFrom, switchMap, take, timer } from 'rxjs'
import {
  AiModelTypeEnum,
  DEFAULT_KNOWLEDGEBASE_WIKI_CONFIG,
  ICopilotModel,
  IKnowledgebase,
  KnowledgeGraphStatus,
  KnowledgeGraphStatusResponse,
  KnowledgebasePermission,
  KnowledgebaseService,
  KnowledgebaseStatusEnum,
  KnowledgebaseTypeEnum,
  KnowledgebaseWikiConfig,
  ModelFeature,
  normalizeKnowledgebaseFAQRecall,
  normalizeKnowledgebaseWikiConfig,
  Store,
  ToastrService,
  getErrorMessage,
  routeAnimations
} from '../../../../../@core'
import { EmojiAvatarComponent } from '../../../../../@shared/avatar/'
import { KnowledgebaseComponent } from '../knowledgebase.component'
import { getKnowledgebaseEmbeddingModelName, requiresKnowledgebaseEmbeddingMigration } from '@xpert-ai/contracts'

function hasRebuildingStatus(value: unknown): value is { status: KnowledgebaseStatusEnum.REBUILDING } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'status' in value &&
    value.status === KnowledgebaseStatusEnum.REBUILDING
  )
}

@Component({
  standalone: true,
  selector: 'xpert-knowledgebase-configuration',
  templateUrl: './configuration.component.html',
  styleUrls: ['./configuration.component.scss'],
  imports: [
    ZardIconComponent,
    RouterModule,
    FormsModule,
    ReactiveFormsModule,
    TranslateModule,
    ...ZardFormImports,
    ...ZardTooltipImports,
    XpSelectComponent,
    EmojiAvatarComponent,
    CopilotModelSelectComponent,
    ZardSwitchComponent,
    ZardInputDirective,
    ZardToggleGroupComponent,
    ZardToggleGroupItemComponent,
    KnowledgeRetrievalSettingsComponent
  ],
  animations: [routeAnimations]
})
export class KnowledgeConfigurationComponent {
  KnowledgebasePermission = KnowledgebasePermission
  KnowledgeGraphStatus = KnowledgeGraphStatus
  DisplayBehaviour = DisplayBehaviour
  eModelType = AiModelTypeEnum
  eModelFeature = ModelFeature

  readonly knowledgebaseService = inject(KnowledgebaseService)
  readonly _toastrService = inject(ToastrService)
  readonly #store = inject(Store)
  readonly #router = inject(Router)
  readonly #route = inject(ActivatedRoute)
  readonly knowledgebaseComponent = inject(KnowledgebaseComponent)
  readonly #translate = inject(I18nService)
  readonly #destroyRef = inject(DestroyRef)
  readonly #confirm = injectConfirm()

  readonly organizationId = toSignal(this.#store.selectOrganizationId())
  readonly knowledgebase = this.knowledgebaseComponent.knowledgebase
  readonly isFAQ = computed(() => this.knowledgebase()?.type === KnowledgebaseTypeEnum.FAQ)
  readonly isWiki = computed(() => normalizeKnowledgebaseWikiConfig(this.knowledgebase()?.wikiConfig).enabled)
  readonly rebuildFailed = computed(() => this.knowledgebase()?.status === KnowledgebaseStatusEnum.REBUILD_FAILED)
  readonly rebuilding = computed(() => this.knowledgebase()?.status === KnowledgebaseStatusEnum.REBUILDING)

  readonly pristine = signal(true)
  readonly knowledgebaseModel = linkedModel({
    initialValue: null,
    compute: () => this.knowledgebase(),
    update: (knowledgebase) => {
      this.pristine.set(false)
    }
  })

  readonly avatar = attrModel(this.knowledgebaseModel, 'avatar')
  readonly name = attrModel(this.knowledgebaseModel, 'name')
  readonly description = attrModel(this.knowledgebaseModel, 'description')
  readonly chatModel = attrModel(this.knowledgebaseModel, 'chatModel')
  readonly wikiModel = attrModel(this.knowledgebaseModel, 'wikiModel')
  readonly visionModel = attrModel(this.knowledgebaseModel, 'visionModel')
  readonly wikiConfig = linkedModel<KnowledgebaseWikiConfig>({
    initialValue: DEFAULT_KNOWLEDGEBASE_WIKI_CONFIG,
    compute: () => normalizeKnowledgebaseWikiConfig(this.knowledgebase()?.wikiConfig),
    update: (wikiConfig) => {
      this.knowledgebaseModel.update((knowledgebase) => ({ ...knowledgebase, wikiConfig }))
    }
  })
  readonly copilotModel = linkedModel<Partial<ICopilotModel> | null>({
    initialValue: null,
    compute: () => this.knowledgebase()?.pendingCopilotModel ?? this.knowledgebase()?.copilotModel ?? null,
    update: () => {
      this.pristine.set(false)
    }
  })
  readonly embeddingModelDraftChanged = computed(() => this.embeddingModelChanged())
  readonly embeddingMigrationRequired = computed(
    () =>
      this.embeddingModelDraftChanged() &&
      requiresKnowledgebaseEmbeddingMigration(this.knowledgebase()?.copilotModel, this.copilotModel())
  )
  readonly embeddingMigrationModels = computed(() => ({
    from: getKnowledgebaseEmbeddingModelName(this.knowledgebase()?.copilotModel),
    to: getKnowledgebaseEmbeddingModelName(this.copilotModel())
  }))
  readonly permission = attrModel(this.knowledgebaseModel, 'permission')
  readonly incrementalSyncEnabled = attrModel(this.knowledgebaseModel, 'incrementalSyncEnabled')
  readonly parserConfig = attrModel(this.knowledgebaseModel, 'parserConfig')
  readonly chunkSize = attrModel(this.parserConfig, 'chunkSize')
  readonly chunkOverlap = attrModel(this.parserConfig, 'chunkOverlap')
  readonly embeddingBatchSize = attrModel(this.parserConfig, 'embeddingBatchSize')

  readonly retrieval = linkedModel({
    initialValue: null,
    compute: () => this.knowledgebase(),
    update: (retrieval) => {
      this.knowledgebaseModel.update((kb) => {
        kb.recall = retrieval?.recall
        kb.rerankModel = retrieval?.rerankModel
        kb.rerankModelId = retrieval?.rerankModelId
        kb.graphRag = retrieval?.graphRag
        return { ...kb }
      })
    }
  })

  readonly permissions = computed(() => {
    const language = this.#translate.language()
    return [
      {
        value: KnowledgebasePermission.Private,
        label: this.#translate.instant('XP.Knowledgebase.Permission_Private', { Default: 'Private' })
      },
      {
        value: KnowledgebasePermission.Organization,
        label: this.#translate.instant('XP.Knowledgebase.Permission_Organization', { Default: 'Organization' })
      },
      {
        value: KnowledgebasePermission.Public,
        label: this.#translate.instant('XP.Knowledgebase.Permission_Public', { Default: 'Public' })
      }
    ]
  })

  readonly loading = signal(false)
  readonly graphLoading = signal(false)
  readonly graphStatus = signal<KnowledgeGraphStatusResponse | null>(null)
  readonly #pollingRebuild = signal(false)
  readonly #pollingGraph = signal(false)

  readonly #rebuildPollingEffect = effect(() => {
    if (this.rebuilding()) {
      this.pollRebuildStatus()
    }
  })

  readonly #graphStatusEffect = effect(() => {
    const knowledgebaseId = this.knowledgebase()?.id
    if (knowledgebaseId) {
      this.refreshGraphStatus()
    }
  })

  private embeddingModelChanged() {
    const active = this.knowledgebase()?.pendingCopilotModel ?? this.knowledgebase()?.copilotModel
    const selected = this.copilotModel()
    return (
      JSON.stringify(this.toComparableCopilotModelConfig(selected)) !==
      JSON.stringify(this.toComparableCopilotModelConfig(active))
    )
  }

  private toComparableCopilotModelConfig(model: Partial<ICopilotModel> | null | undefined) {
    return model ? { id: model.id, ...this.toCopilotModelConfig(model) } : null
  }

  private toCopilotModelConfig(model: Partial<ICopilotModel> | null | undefined) {
    if (!model) {
      return null
    }

    return {
      copilotId: model.copilotId,
      referencedId: model.referencedId,
      modelType: model.modelType,
      model: model.model,
      options: model.options
    }
  }

  updateWikiConfig<K extends keyof KnowledgebaseWikiConfig>(key: K, value: KnowledgebaseWikiConfig[K]) {
    this.wikiConfig.update((current) => ({ ...current, [key]: value }))
  }

  async save() {
    if (this.rebuilding() || this.loading()) {
      return
    }

    const embeddingModelChanged = this.embeddingModelDraftChanged()
    if (this.isWiki() && !(this.wikiModel() || this.chatModel())) {
      this._toastrService.error('XP.Knowledgebase.WorkspaceConfiguration.Validation.WikiModelRequired', '', {
        Default: 'Select a Wiki generation model or configure the general LLM.'
      })
      return
    }
    const confirmModelCharges = this.requiresPaidWikiRebuild()
    const embeddingMigration = this.embeddingMigrationRequired()
    if (embeddingMigration || confirmModelCharges) {
      const knowledgebaseId = this.knowledgebase().id
      this.loading.set(true)
      try {
        const confirmed = await firstValueFrom(
          this.#confirm<boolean>({
            title: this.#translate.instant(
              embeddingMigration ? 'XP.Knowledgebase.EmbeddingMigration.Title' : 'XP.Knowledgebase.Wiki.Rebuild'
            ),
            information: [
              ...(embeddingMigration
                ? [
                    this.#translate.instant(
                      'XP.Knowledgebase.EmbeddingMigration.Confirm',
                      this.embeddingMigrationModels()
                    )
                  ]
                : []),
              ...(confirmModelCharges
                ? [
                    this.#translate.instant('XP.Knowledgebase.Wiki.RebuildConfirm', {
                      Default: 'This Wiki change rebuilds existing content and may incur model charges. Continue?'
                    })
                  ]
                : [])
            ].join('\n\n')
          }),
          { defaultValue: false }
        )
        if (
          !confirmed ||
          this.#destroyRef.destroyed ||
          this.knowledgebase()?.id !== knowledgebaseId ||
          this.rebuilding()
        )
          return
      } catch (error) {
        this._toastrService.error(getErrorMessage(error))
        return
      } finally {
        this.loading.set(false)
      }
    }
    this.loading.set(true)
    const draft = this.knowledgebaseModel()
    if (!draft) {
      this.loading.set(false)
      return
    }
    const payload: Partial<IKnowledgebase> = {
      name: draft.name,
      avatar: draft.avatar,
      description: draft.description,
      permission: draft.permission,
      incrementalSyncEnabled: draft.incrementalSyncEnabled,
      parserConfig: draft.parserConfig,
      chatModel: draft.chatModel ?? null,
      visionModel: draft.visionModel ?? null,
      recall: draft.recall,
      rerankModel: draft.rerankModel ?? null,
      rerankModelId: draft.rerankModel?.id ?? draft.rerankModelId ?? null,
      graphRag: draft.graphRag
    }
    if (this.isFAQ()) {
      payload.recall = normalizeKnowledgebaseFAQRecall(payload.recall)
      payload.graphRag = {
        ...(payload.graphRag ?? {}),
        enabled: false,
        mode: payload.recall.mode
      }
    }
    if (embeddingModelChanged) {
      payload.copilotModel = this.toCopilotModelConfig(this.copilotModel())
      delete payload.copilotModelId
    } else {
      delete payload.copilotModel
      delete payload.copilotModelId
    }
    if (!this.chatModel()) {
      payload.chatModel = null
      payload.chatModelId = null
    }
    if (!this.visionModel()) {
      payload.visionModel = null
      payload.visionModelId = null
    }

    const knowledgebaseId = this.knowledgebase().id
    const request$ = this.isWiki()
      ? this.knowledgebaseService.updateWikiConfiguration(knowledgebaseId, {
          settings: payload,
          wikiConfig: normalizeKnowledgebaseWikiConfig(this.wikiConfig()),
          wikiModel: this.wikiModel() ?? null,
          confirmModelCharges,
          maxModelInvocations: Math.max(20, (this.knowledgebase()?.documentNum || 1) * 20),
          maxEstimatedTokens: Math.max(200_000, (this.knowledgebase()?.documentNum || 1) * 200_000)
        })
      : this.knowledgebaseService.update(knowledgebaseId, payload)

    request$.subscribe({
      next: (knowledgebase) => {
        this.loading.set(false)
        this._toastrService.success('XP.Messages.SavedSuccessfully', { Default: 'Saved successfully' })
        this.knowledgebaseComponent.refresh()
        this.refreshGraphStatus()
        this.pristine.set(true)
        if (hasRebuildingStatus(knowledgebase)) {
          this.pollRebuildStatus()
        }
      },
      error: (error) => {
        this._toastrService.error(getErrorMessage(error))
        this.loading.set(false)
      }
    })
  }

  private requiresPaidWikiRebuild() {
    const knowledgebase = this.knowledgebase()
    if (!this.isWiki() || !knowledgebase?.documentNum) return false
    const currentConfig = normalizeKnowledgebaseWikiConfig(knowledgebase.wikiConfig)
    const nextConfig = normalizeKnowledgebaseWikiConfig(this.wikiConfig())
    const currentModel = knowledgebase.wikiModel ?? knowledgebase.chatModel
    const nextModel = this.wikiModel() ?? this.chatModel()
    return (
      JSON.stringify(currentConfig) !== JSON.stringify(nextConfig) ||
      JSON.stringify(this.toComparableCopilotModelConfig(currentModel)) !==
        JSON.stringify(this.toComparableCopilotModelConfig(nextModel))
    )
  }

  recoverEmbeddingRebuild() {
    this.runEmbeddingRecovery(false)
  }

  retryEmbeddingRebuild() {
    this.runEmbeddingRecovery(true)
  }

  private runEmbeddingRecovery(retry: boolean) {
    const id = this.knowledgebase()?.id
    if (!id || this.loading()) return
    this.loading.set(true)
    const request = retry
      ? this.knowledgebaseService.retryEmbeddingRebuild(id)
      : this.knowledgebaseService.recoverEmbeddingRebuild(id)
    request
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.#destroyRef)
      )
      .subscribe({
        next: () => {
          this.knowledgebaseComponent.refresh()
          if (retry) this.pollRebuildStatus()
        },
        error: (error) => this._toastrService.error(getErrorMessage(error))
      })
  }

  private pollRebuildStatus() {
    const knowledgebaseId = this.knowledgebase()?.id
    if (!knowledgebaseId || this.#pollingRebuild()) {
      return
    }

    this.#pollingRebuild.set(true)
    timer(0, 2000)
      .pipe(
        switchMap(() => this.knowledgebaseService.getDetail(knowledgebaseId)),
        filter((knowledgebase) => knowledgebase.status !== KnowledgebaseStatusEnum.REBUILDING),
        take(1),
        takeUntilDestroyed(this.#destroyRef),
        finalize(() => {
          this.#pollingRebuild.set(false)
        })
      )
      .subscribe({
        next: () => {
          this.knowledgebaseComponent.refresh()
        },
        error: (error) => {
          this._toastrService.error(getErrorMessage(error))
        }
      })
  }

  refreshGraphStatus() {
    const knowledgebaseId = this.knowledgebase()?.id
    if (!knowledgebaseId || this.isFAQ()) {
      return
    }

    this.knowledgebaseService
      .getGraphStatus(knowledgebaseId)
      .pipe(take(1), takeUntilDestroyed(this.#destroyRef))
      .subscribe({
        next: (status) => {
          this.graphStatus.set(status)
          if (status.status === KnowledgeGraphStatus.INDEXING) {
            this.pollGraphStatus()
          }
        },
        error: () => {
          this.graphStatus.set(null)
        }
      })
  }

  rebuildGraph() {
    const knowledgebaseId = this.knowledgebase()?.id
    if (!knowledgebaseId || !this.knowledgebase()?.graphRag?.enabled) {
      return
    }

    this.graphLoading.set(true)
    this.knowledgebaseService
      .rebuildGraph(knowledgebaseId)
      .pipe(
        take(1),
        takeUntilDestroyed(this.#destroyRef),
        finalize(() => {
          this.graphLoading.set(false)
        })
      )
      .subscribe({
        next: () => {
          this._toastrService.success('XP.Knowledgebase.GraphRebuildStarted', { Default: 'Graph rebuild started' })
          this.refreshGraphStatus()
          this.pollGraphStatus()
        },
        error: (error) => {
          this._toastrService.error(getErrorMessage(error))
        }
      })
  }

  private pollGraphStatus() {
    const knowledgebaseId = this.knowledgebase()?.id
    if (!knowledgebaseId || this.#pollingGraph()) {
      return
    }

    this.#pollingGraph.set(true)
    timer(0, 2500)
      .pipe(
        switchMap(() => this.knowledgebaseService.getGraphStatus(knowledgebaseId)),
        filter((status) => status.status !== KnowledgeGraphStatus.INDEXING),
        take(1),
        takeUntilDestroyed(this.#destroyRef),
        finalize(() => {
          this.#pollingGraph.set(false)
        })
      )
      .subscribe({
        next: (status) => {
          this.graphStatus.set(status)
          this.knowledgebaseComponent.refresh()
        },
        error: (error) => {
          this._toastrService.error(getErrorMessage(error))
        }
      })
  }

  cancel() {
    this.#router.navigate(['../..'], { relativeTo: this.#route })
  }
}

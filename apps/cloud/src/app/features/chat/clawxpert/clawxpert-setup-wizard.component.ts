import { CommonModule } from '@angular/common'
import { DialogRef } from '@angular/cdk/dialog'
import { Component, computed, effect, inject, signal, viewChild } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { FormsModule } from '@angular/forms'
import { ActivatedRoute } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { XpDialogFrameImports, ZardButtonComponent, ZardSwitchComponent } from '@xpert-ai/headless-ui'
import { API_PREFIX } from '@cloud/app/@core/state/constants'
import { PluginApplicationService, PLUGIN_APPLICATION_API } from '../../../@core/services/plugin-application.service'
import { SetupApplicationsComponent } from '@cloud/app/@shared/applications/setup-applications.component'
import { DefaultModelRole } from '@xpert-ai/contracts'
import { catchError, firstValueFrom, map, of } from 'rxjs'
import {
  AiFeatureEnum,
  AiModelTypeEnum,
  CopilotServerService,
  getErrorMessage,
  ICopilot,
  ICopilotModel,
  ICopilotWithProvider,
  Store,
  ToastrService
} from '../../../@core'
import { CopilotConfigFormComponent } from '../../../@shared/copilot'
import { ClawXpertBootstrapService, resolveFirstClawXpertLlmModel } from './clawxpert-bootstrap.service'
import { ClawXpertFacade } from './clawxpert.facade'

const SUPPRESS_SETUP_WARNINGS = {
  suppressAutoPublishWarning: true
}

type InitializationStatus = {
  key: string
  params?: {
    name?: string
  }
}

@Component({
  standalone: true,
  selector: 'xp-clawxpert-setup-wizard',
  providers: [
    { provide: PLUGIN_APPLICATION_API, useValue: `${API_PREFIX}/system/setup/apps` },
    PluginApplicationService
  ],
  imports: [
    CommonModule,
    FormsModule,
    TranslateModule,
    ...XpDialogFrameImports,
    ZardButtonComponent,
    ZardSwitchComponent,
    CopilotConfigFormComponent,
    SetupApplicationsComponent
  ],
  template: `
    <div
      xpDialogLayout="wide"
      xpDialogPurpose="workflow"
      class="max-h-[min(46rem,calc(100dvh-2rem))] w-[min(58rem,calc(100vw-2rem))]"
    >
      <header xpDialogHeader>
        <h2 xpDialogHeading>{{ 'XP.Chat.ClawXpert.OnboardingTitle' | translate }}</h2>
        <p xpDialogDescription>{{ 'XP.Chat.ClawXpert.OnboardingDesc' | translate }}</p>
      </header>

      <section xpDialogBody data-onboarding-step="default-clawxpert">
        @if (llmCopilots() === null) {
          <div class="mt-4 flex min-h-48 items-center justify-center gap-2 text-sm text-text-secondary">
            <i class="ri-loader-4-line animate-spin"></i>
            <span>{{ 'XP.Chat.ClawXpert.CheckingModelProviders' | translate }}</span>
          </div>
        } @else {
          <div
            data-clawxpert-default-install
            class="rounded-xl border border-divider-regular bg-background-default-subtle p-4"
          >
            <div class="flex items-start gap-3">
              <div
                class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-divider-regular bg-components-card-bg text-lg text-text-secondary"
              >
                C
              </div>
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-2">
                  <div class="text-sm font-semibold text-text-primary">ClawXpert</div>
                  <span class="rounded-full bg-components-card-bg px-2 py-0.5 text-xs text-text-tertiary">
                    {{ 'XP.Chat.ClawXpert.DefaultInstallBadge' | translate }}
                  </span>
                </div>
                <div class="mt-1 text-sm leading-6 text-text-secondary">
                  {{ 'XP.Chat.ClawXpert.DefaultInstallCardDesc' | translate }}
                </div>
                @if (hasSelectedCopilotModel()) {
                  <div class="mt-2 text-xs text-text-tertiary">
                    {{ 'XP.Chat.ClawXpert.DefaultModelReady' | translate: { model: defaultCopilotModelLabel() } }}
                  </div>
                } @else if (enablingPrimaryCopilot()) {
                  <div class="mt-2 flex items-center gap-2 text-xs text-text-tertiary">
                    <i class="ri-loader-4-line animate-spin"></i>
                    {{ 'XP.Chat.ClawXpert.PreparingModelProvider' | translate }}
                  </div>
                } @else {
                  <div class="mt-2 text-xs text-text-tertiary">
                    {{ 'XP.Chat.ClawXpert.DefaultModelUnavailable' | translate }}
                  </div>
                }
              </div>
            </div>
          </div>

          <div class="flex items-start justify-between gap-4 py-2">
            <div class="min-w-0">
              <div class="text-sm font-medium text-text-primary">
                {{ 'XP.Xpert.IsolateWorkspaceDataByUser' | translate: { Default: 'Isolate runtime data by user' } }}
              </div>
              <div class="mt-1 text-xs leading-5 text-text-secondary">
                {{
                  'XP.Xpert.IsolateWorkspaceDataByUserHint'
                    | translate
                      : {
                          Default:
                            'When enabled, each user gets separate runtime files. Otherwise all users who can run the expert share the same files.'
                        }
                }}
              </div>
            </div>
            <z-switch
              zSize="sm"
              class="shrink-0"
              [ngModel]="isolateWorkspaceData()"
              (ngModelChange)="isolateWorkspaceData.set($event)"
            />
          </div>

          @if (!hasSelectedCopilotModel() && hasCopilotFeature()) {
            <div data-model-provider-config-form class="border-t border-divider-regular pt-4">
              <div class="min-w-0">
                <div class="text-sm font-semibold text-text-primary">
                  {{ 'XP.Chat.ClawXpert.ModelProviderStepTitle' | translate }}
                </div>
                <p class="mt-1 text-sm leading-6 text-text-secondary">
                  {{ 'XP.Chat.ClawXpert.ModelProviderStepDesc' | translate }}
                </p>
              </div>

              @if (showModelProviderForm()) {
                <xp-copilot-config-form
                  class="mt-4 w-full"
                  [copilot]="primaryCopilot()"
                  (saved)="onModelProviderSaved()"
                />
              } @else if (enablingPrimaryCopilot()) {
                <div class="mt-4 flex items-center gap-2 text-sm text-text-secondary">
                  <i class="ri-loader-4-line animate-spin"></i>
                  {{ 'XP.Chat.ClawXpert.PreparingModelProvider' | translate }}
                </div>
              } @else {
                <div class="mt-4 text-sm font-medium text-text-primary">
                  {{ 'XP.Chat.ClawXpert.ContactAdminForModelProvider' | translate }}
                </div>
                <div class="mt-1 text-sm leading-6 text-text-secondary">
                  {{ 'XP.Chat.ClawXpert.ContactAdminForModelProviderDesc' | translate }}
                </div>
              }
            </div>
          }

          <xp-setup-applications
            class="mt-5"
            data-clawxpert-applications
            [embedded]="true"
            [disabled]="creatingXpert() || savingModelProvider() || enablingPrimaryCopilot()"
            [workspaceDataScope]="isolateWorkspaceData() ? 'user' : 'shared'"
          />
        }
      </section>

      <footer xpDialogFooter class="flex-col items-stretch sm:flex-row sm:items-center sm:justify-between">
        <div class="min-w-0 text-sm text-text-tertiary">
          @if (initializationError(); as error) {
            <div
              data-clawxpert-initialization-error
              class="max-w-xl rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm leading-5 text-destructive"
            >
              {{ error }}
            </div>
          } @else if (initializationStatus(); as status) {
            <div data-clawxpert-initialization-status class="flex items-center gap-2 text-text-secondary">
              <i class="ri-loader-4-line animate-spin"></i>
              <span>{{ status.key | translate: status.params }}</span>
            </div>
          } @else if (!hasLoadedLlmModelProviders()) {
            {{ 'XP.Chat.ClawXpert.CheckingModelProviders' | translate }}
          } @else if (!hasCopilotFeature()) {
            {{ 'XP.Chat.ClawXpert.CopilotFeatureDisabled' | translate }}
          } @else if (!hasSelectedCopilotModel()) {
            {{ 'XP.Chat.ClawXpert.ModelProviderRequiredBeforeCreate' | translate }}
          } @else if (applicationsBusy()) {
            {{ 'XP.Onboarding.ApplicationsPreparing' | translate }}
          } @else {
            {{ 'XP.Chat.ClawXpert.ReadyToInitialize' | translate }}
          }
        </div>

        <div class="flex shrink-0 items-center justify-end gap-2">
          <button
            z-button
            zType="ghost"
            type="button"
            [disabled]="creatingXpert() || savingModelProvider() || enablingPrimaryCopilot()"
            (click)="cancelInitialization()"
          >
            {{ 'XP.Chat.ClawXpert.ExitOnboarding' | translate }}
          </button>
          @if (hasLoadedLlmModelProviders()) {
            @if (!hasSelectedCopilotModel() && hasCopilotFeature()) {
              <button
                z-button
                zType="default"
                type="button"
                [zLoading]="savingModelProvider()"
                [zDisabled]="modelProviderSaveDisabled()"
                (click)="saveModelProvider()"
              >
                {{ 'XP.Chat.ClawXpert.SaveModelProvider' | translate }}
              </button>
            } @else {
              <button
                z-button
                zType="default"
                type="button"
                [zLoading]="creatingXpert()"
                [zDisabled]="creatingXpert() || !canCreateXpert()"
                (click)="completeInitialization()"
              >
                {{ 'XP.Chat.ClawXpert.CompleteInitialization' | translate }}
              </button>
            }
          }
        </div>
      </footer>
    </div>
  `
})
export class ClawXpertSetupWizardComponent {
  readonly #bootstrap = inject(ClawXpertBootstrapService)
  readonly #facade = inject(ClawXpertFacade)
  readonly #route = inject(ActivatedRoute)
  readonly #dialogRef = inject<DialogRef<unknown> | null>(DialogRef, { optional: true })
  readonly #copilotServer = inject(CopilotServerService)
  readonly #store = inject(Store)
  readonly #toastr = inject(ToastrService)
  readonly modelProviderForm = viewChild(CopilotConfigFormComponent)
  readonly applicationCatalog = viewChild(SetupApplicationsComponent)
  readonly applicationsBusy = computed(() => this.applicationCatalog()?.hasActiveSetup() ?? false)
  readonly creatingXpert = signal(false)
  readonly enablingPrimaryCopilot = signal(false)
  readonly savingModelProvider = signal(false)
  readonly selectedCopilotModel = signal<ICopilotModel | null>(null)
  readonly isolateWorkspaceData = signal(this.#route.snapshot.queryParamMap.get('workspaceDataScope') === 'user')
  readonly initializationStatus = signal<InitializationStatus | null>(null)
  readonly initializationError = signal<string | null>(null)

  readonly primaryCopilot = toSignal(
    this.#copilotServer
      .getDefaultModelSetup(DefaultModelRole.Primary)
      .pipe(catchError(() => of<ICopilot | null>(null))),
    { initialValue: null }
  )
  readonly showModelProviderForm = computed(() => !!this.primaryCopilot()?.enabled)

  readonly llmCopilots = toSignal(
    this.#copilotServer.getCopilotModels(AiModelTypeEnum.LLM).pipe(
      map((items) => items ?? []),
      catchError(() => of([] as ICopilotWithProvider[]))
    ),
    {
      initialValue: null as ICopilotWithProvider[] | null
    }
  )
  readonly hasLoadedLlmModelProviders = computed(() => this.llmCopilots() !== null)
  readonly hasCopilotFeature = computed(() => {
    return !this.#store.featureContextHydrated || this.#store.hasFeatureEnabled(AiFeatureEnum.FEATURE_COPILOT)
  })
  readonly availableModelCount = computed(() => {
    return (this.llmCopilots() ?? []).reduce(
      (total, copilot) => total + (copilot.providerWithModels?.models?.length ?? 0),
      0
    )
  })
  readonly hasLlmModelProvider = computed(() => this.availableModelCount() > 0)
  readonly hasSelectedCopilotModel = computed(() => {
    const model = this.selectedCopilotModel()
    return !!model?.copilotId && !!model.model
  })
  readonly canCreateXpert = computed(
    () => this.hasLoadedLlmModelProviders() && this.hasSelectedCopilotModel() && !this.applicationsBusy()
  )

  constructor() {
    effect(() => {
      if (this.selectedCopilotModel()) {
        return
      }

      const firstModel = this.resolveFirstCopilotModel()
      if (firstModel) {
        this.selectedCopilotModel.set(firstModel)
      }
    })

    effect(() => {
      if (this.hasLoadedLlmModelProviders() && !this.hasLlmModelProvider()) {
        void this.prepareModelProviderStep()
      }
    })
  }

  onModelProviderSaved() {
    const model = this.readFormCopilotModel()
    if (model) {
      this.selectedCopilotModel.set(model)
    }
    this.#copilotServer.refresh()
  }

  modelProviderSaveDisabled() {
    const form = this.modelProviderForm()
    return (
      this.savingModelProvider() ||
      this.enablingPrimaryCopilot() ||
      !this.showModelProviderForm() ||
      !form?.canSubmit() ||
      !form?.hasSelectedModel()
    )
  }

  async saveModelProvider() {
    const form = this.modelProviderForm()
    if (!form || this.modelProviderSaveDisabled()) {
      return
    }

    this.savingModelProvider.set(true)
    try {
      const saved = await form.submit()
      if (saved) {
        this.onModelProviderSaved()
      }
    } finally {
      this.savingModelProvider.set(false)
    }
  }

  completeInitialization() {
    void this.initializeClawXpert()
  }

  cancelInitialization() {
    if (this.creatingXpert() || this.savingModelProvider() || this.enablingPrimaryCopilot()) return
    this.#dialogRef?.close()
  }

  private async initializeClawXpert() {
    const selectedCopilotModel = this.selectedCopilotModel()
    if (this.creatingXpert() || !this.canCreateXpert() || !selectedCopilotModel) {
      return
    }

    this.creatingXpert.set(true)
    this.initializationError.set(null)
    this.initializationStatus.set({
      key: 'XP.Chat.ClawXpert.InitializingDefault'
    })
    try {
      const createOptions = {
        ...SUPPRESS_SETUP_WARNINGS,
        workspaceDataScope: this.isolateWorkspaceData() ? ('user' as const) : ('shared' as const)
      }
      const xpert = await this.#bootstrap.createClawXpert(selectedCopilotModel, createOptions)
      this.initializationStatus.set({
        key: 'XP.Chat.ClawXpert.BindingInitialized'
      })
      await this.#facade.bindPublishedXpert(xpert, {
        bindNextConversationToXpert: true,
        navigateToChat: true,
        notifySuccess: false,
        notifyError: false,
        rethrowOnError: true
      })
      this.#dialogRef?.close()
    } catch (error) {
      this.initializationError.set(getErrorMessage(error))
    } finally {
      this.initializationStatus.set(null)
      this.creatingXpert.set(false)
    }
  }

  defaultCopilotModelLabel() {
    const model = this.selectedCopilotModel()
    return model?.model ?? ''
  }

  private async prepareModelProviderStep() {
    if (
      !this.hasCopilotFeature() ||
      !this.hasLoadedLlmModelProviders() ||
      this.hasLlmModelProvider() ||
      this.enablingPrimaryCopilot() ||
      this.primaryCopilot()?.enabled
    ) {
      return
    }

    this.enablingPrimaryCopilot.set(true)
    try {
      await firstValueFrom(this.#copilotServer.prepareDefaultModelSetup(DefaultModelRole.Primary))
      this.#copilotServer.refresh()
    } catch (error) {
      this.#toastr.error(getErrorMessage(error))
    } finally {
      this.enablingPrimaryCopilot.set(false)
    }
  }

  private resolveFirstCopilotModel(): ICopilotModel | null {
    return resolveFirstClawXpertLlmModel(this.llmCopilots())
  }

  private readFormCopilotModel(): ICopilotModel | null {
    const value: unknown = this.modelProviderForm()?.formGroup.value.copilotModel
    return normalizeCopilotModelSelection(value)
  }
}

function readNonEmptyString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function normalizeCopilotModelSelection(value: unknown): ICopilotModel | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }

  const copilotId = readNonEmptyString(Reflect.get(value, 'copilotId'))
  const model = readNonEmptyString(Reflect.get(value, 'model'))
  if (!copilotId || !model) {
    return null
  }

  return {
    copilotId,
    model,
    modelType: AiModelTypeEnum.LLM
  }
}

import { HttpParams } from '@angular/common/http'
import { inject, Injectable } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { ICopilotModel, OrganizationBaseCrudService } from '@cloud/app/@core/state'
import { toParams } from '@xpert-ai/headless-ui'
import { NGXLogger } from 'ngx-logger'
import { BehaviorSubject, filter, firstValueFrom, Observable, shareReplay, switchMap } from 'rxjs'
import { API_COPILOT, API_XPERT_ROLE } from '../constants/app.constants'
import {
  AiModelTypeEnum,
  LegacyProviderRole,
  DefaultModelRole,
  IAiProviderEntity,
  ICopilot,
  ICopilotWithProvider,
  ParameterRule
} from '../types'
import { ConnectionDeletionImpact, ConnectionImpact, RoleDefaultInput, RoleDefaultSetting } from '@xpert-ai/contracts'

type StatisticsFilters = {
  model?: string | null
  userId?: string | null
}

@Injectable({ providedIn: 'root' })
export class CopilotServerService extends OrganizationBaseCrudService<ICopilot> {
  readonly #logger = inject(NGXLogger)

  readonly refresh$ = new BehaviorSubject(false)

  private readonly modelsByType = new Map<AiModelTypeEnum, Observable<ICopilotWithProvider[]>>()
  private readonly xpertModelsByType = new Map<string, Observable<ICopilotWithProvider[]>>()
  private readonly managementModelsByType = new Map<AiModelTypeEnum, Observable<ICopilotWithProvider[]>>()
  private readonly aiProviders$ = new BehaviorSubject<IAiProviderEntity[] | null>(null)
  private aiProvidersRequest: Promise<IAiProviderEntity[]> | null = null

  /**
   * All available copilots (enabled or tenant free quota)
   */
  private readonly copilots$ = this.refresh$.pipe(
    switchMap(() => this.selectOrganizationId()),
    switchMap(() => this.httpClient.get<ICopilot[]>(this.apiBaseUrl + `/availables`)),
    shareReplay(1)
  )

  constructor() {
    super(API_COPILOT)
  }

  refresh() {
    this.refresh$.next(true)
  }

  getConnectionReferences(id: string) {
    return this.httpClient.get<ConnectionImpact>(`${this.apiBaseUrl}/${id}/references`)
  }

  getConnectionDeletionImpact(id: string) {
    return this.httpClient.get<ConnectionDeletionImpact>(`${this.apiBaseUrl}/${id}/deletion-impact`)
  }

  deleteConnection(id: string) {
    return this.httpClient.delete<void>(`${this.apiBaseUrl}/${id}`)
  }

  getDefaultModelImpact() {
    return this.httpClient.get<{ role: string; assistants: number; agents: number }[]>(
      this.apiBaseUrl + '/role-defaults/impact'
    )
  }

  getRoleDefaults() {
    return this.httpClient.get<RoleDefaultSetting[]>(`${this.apiBaseUrl}/role-defaults`)
  }

  saveRoleDefaults(defaults: RoleDefaultInput[]) {
    return this.httpClient.put<RoleDefaultSetting[]>(`${this.apiBaseUrl}/role-defaults`, { defaults })
  }

  getCopilots() {
    return this.copilots$
  }

  getDefaultModel(role: DefaultModelRole) {
    return this.refresh$.pipe(
      switchMap(() => this.selectOrganizationId()),
      switchMap(() => this.httpClient.get<ICopilot | null>(this.apiBaseUrl + `/default-models/${role}`))
    )
  }

  /** @deprecated Use getDefaultModel. */
  getAvailableByRole(role: DefaultModelRole) {
    return this.getDefaultModel(role)
  }

  getDefaultModelSetup(role: DefaultModelRole) {
    return this.refresh$.pipe(
      switchMap(() => this.selectOrganizationId()),
      switchMap(() => this.httpClient.get<ICopilot | null>(`${this.apiBaseUrl}/default-models/${role}/setup`))
    )
  }

  prepareDefaultModelSetup(role: DefaultModelRole) {
    return this.httpClient.post<ICopilot | null>(`${this.apiBaseUrl}/default-models/${role}/setup`, {})
  }

  getAiProviders() {
    if (this.aiProviders$.value === null) {
      void this.refreshAiProviders().catch((error) => {
        this.#logger.error('Failed to load AI providers', error)
      })
    }

    return this.aiProviders$.pipe(filter((providers): providers is IAiProviderEntity[] => providers !== null))
  }

  async refreshAiProviders() {
    if (this.aiProvidersRequest) {
      return this.aiProvidersRequest
    }

    this.aiProvidersRequest = firstValueFrom(this.httpClient.get<IAiProviderEntity[]>(API_COPILOT + `/providers`))
      .then((providers) => {
        this.aiProviders$.next(providers)
        return providers
      })
      .finally(() => {
        this.aiProvidersRequest = null
      })

    return this.aiProvidersRequest
  }

  /**
   * Get AI models by type from cache or server.
   *
   * @param type
   * @returns
   */
  getCopilotModels(type: AiModelTypeEnum) {
    if (!this.modelsByType.get(type)) {
      this.modelsByType.set(
        type,
        this.refresh$.pipe(
          switchMap(() => this.selectOrganizationId()),
          switchMap(() =>
            this.httpClient.get<ICopilotWithProvider[]>(API_COPILOT + '/models', { params: toParams({ type }) })
          ),
          shareReplay({ bufferSize: 1, refCount: true })
        )
      )
    }
    return this.modelsByType.get(type)
  }

  getXpertCopilotModels(xpertId: string, type: AiModelTypeEnum) {
    const key = `${xpertId}:${type}`
    if (!this.xpertModelsByType.has(key)) {
      this.xpertModelsByType.set(
        key,
        this.refresh$.pipe(
          switchMap(() => this.selectOrganizationId()),
          switchMap(() =>
            this.httpClient.get<ICopilotWithProvider[]>(`${API_XPERT_ROLE}/${xpertId}/model-catalog`, {
              params: toParams({ type })
            })
          ),
          shareReplay({ bufferSize: 1, refCount: true })
        )
      )
    }
    return this.xpertModelsByType.get(key)
  }

  getManagementCopilotModels(type: AiModelTypeEnum) {
    if (!this.managementModelsByType.get(type)) {
      this.managementModelsByType.set(
        type,
        this.refresh$.pipe(
          switchMap(() => this.selectOrganizationId()),
          switchMap(() =>
            this.httpClient.get<ICopilotWithProvider[]>(API_COPILOT + '/management-models', {
              params: toParams({ type })
            })
          ),
          shareReplay({ bufferSize: 1, refCount: true })
        )
      )
    }
    return this.managementModelsByType.get(type)
  }

  /** Read parameter rules for a model in the current user's available catalog. */
  getModelParameterRules(copilotId: string, modelType: AiModelTypeEnum, model: string) {
    return this.httpClient.get<ParameterRule[]>(`${API_COPILOT}/models/${copilotId}/parameter-rules`, {
      params: {
        model,
        modelType
      }
    })
  }

  /** @deprecated Only for legacy connection setup clients. */
  enableCopilot(role: LegacyProviderRole) {
    return this.httpClient.post(this.apiBaseUrl + `/enable/${role}`, {})
  }

  /** @deprecated Disable a connection by ID or configure a default as disabled. */
  disableCopilot(role: LegacyProviderRole) {
    return this.httpClient.post(this.apiBaseUrl + `/disable/${role}`, {})
  }

  generatePrompt(instruction: string, copilotModel: ICopilotModel) {
    return this.httpClient.post<{ prompt: string; variables: { name: string; type: string; description: string }[] }>(
      this.apiBaseUrl + `/generate-prompt`,
      { instruction, copilotModel }
    )
  }

  // Statistics

  getStatisticsDailyConversations(timeRange: string[], filters?: StatisticsFilters) {
    return this.httpClient.get<{ date: string; count?: number }[]>(
      this.apiBaseUrl + `/statistics/daily-conversations`,
      {
        params: this.statisticsParams(timeRange, filters)
      }
    )
  }

  getStatisticsDailyEndUsers(timeRange: string[], filters?: StatisticsFilters) {
    return this.httpClient.get<{ date: string; count?: number }[]>(this.apiBaseUrl + `/statistics/daily-end-users`, {
      params: this.statisticsParams(timeRange, filters)
    })
  }

  getStatisticsAverageSessionInteractions(timeRange: string[], filters?: StatisticsFilters) {
    return this.httpClient.get<{ date: string; count?: number }[]>(
      this.apiBaseUrl + `/statistics/average-session-interactions`,
      {
        params: this.statisticsParams(timeRange, filters)
      }
    )
  }

  getStatisticsDailyMessages(timeRange: string[], filters?: StatisticsFilters) {
    return this.httpClient.get<{ date: string; count?: number }[]>(this.apiBaseUrl + `/statistics/daily-messages`, {
      params: this.statisticsParams(timeRange, filters)
    })
  }

  getStatisticsTokensPerSecond(timeRange: string[], filters?: StatisticsFilters) {
    return this.httpClient.get<{ date: string; count?: number }[]>(this.apiBaseUrl + `/statistics/tokens-per-second`, {
      params: this.statisticsParams(timeRange, filters)
    })
  }

  getStatisticsTokenCost(timeRange: string[], filters?: StatisticsFilters) {
    return this.httpClient.get<{ date: string; tokens: number; chargedPoints: number | null; model: string }[]>(
      this.apiBaseUrl + `/statistics/token-costs`,
      {
        params: this.statisticsParams(timeRange, filters)
      }
    )
  }

  getStatisticsUserSatisfactionRate(timeRange: string[], filters?: StatisticsFilters) {
    return this.httpClient.get<{ date: string; tokens: number; price: number; model: string; currency: string }[]>(
      this.apiBaseUrl + `/statistics/user-satisfaction-rate`,
      {
        params: this.statisticsParams(timeRange, filters)
      }
    )
  }

  getStatisticsModels(timeRange: string[], filters?: Pick<StatisticsFilters, 'userId'>) {
    return this.httpClient.get<{ model: string; tokens: number }[]>(this.apiBaseUrl + `/statistics/models`, {
      params: this.statisticsParams(timeRange, filters)
    })
  }

  statisticsParams(timeRange: string[], filters?: StatisticsFilters) {
    let params = this.timeRangeToParams(new HttpParams(), timeRange)
    if (filters?.model) {
      params = params.set('model', filters.model)
    }
    if (filters?.userId) {
      params = params.set('userId', filters.userId)
    }

    return params
  }

  timeRangeToParams(params: HttpParams, timeRange: string[]) {
    if (timeRange[0]) {
      params = params.set('start', timeRange[0])
    }
    if (timeRange[1]) {
      params = params.set('end', timeRange[1])
    }
    return params
  }
}

export function injectAiProviders() {
  const service = inject(CopilotServerService)
  return toSignal(service.getAiProviders())
}

export function injectCopilotServer() {
  return inject(CopilotServerService)
}

export function injectCopilots() {
  const server = injectCopilotServer()
  return toSignal(server.getCopilots())
}

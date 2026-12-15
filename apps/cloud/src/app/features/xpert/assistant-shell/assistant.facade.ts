import { computed, inject, Injectable, signal } from '@angular/core'
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop'
import { NavigationEnd, Router } from '@angular/router'
import { injectWorkspace } from '@cloud/app/@core/state'
import { ChatKitPetOptions } from '@xpert-ai/chatkit-types'
import { AssistantCode, XpertAPIService } from '../../../@core'
import { ViewHostEventBus } from '../../../@shared/view-extension/view-host-event-bus.service'
import { distinctUntilChanged, EMPTY, filter, map, startWith, switchMap } from 'rxjs'
import { injectAssistantChatkitRuntime } from '../../assistant/assistant-chatkit.runtime'
import { WorkspacePetPreference } from '../../assistant/workspace-pet-preference'
import {
  createKnowledgebaseCitationOpenHostEvent,
  getKnowledgebaseCitationTargetFromEffectEvent
} from '../../assistant/knowledgebase-citation-effect'
import {
  type ChatKitEffectEvent,
  type ChatKitPromptWorkflowEffect,
  type ChatKitWorkspaceSkillEffect,
  getChatKitPromptWorkflowEffect,
  getChatKitWorkspaceSkillEffect
} from '../utils'

type AssistantRouteState = {
  workspaceRouteId: string | null
  xpertRouteId: string | null
}

export type AssistantContext = {
  workspaceId: string | null
  xpertId: string | null
}

export type AssistantWorkbenchRequestContext = {
  env?: Record<string, string>
  context?: Record<string, unknown>
}

export type PromptWorkflowRefreshEvent = ChatKitPromptWorkflowEffect & {
  nonce: number
}

export type WorkspaceSkillRefreshEvent = ChatKitWorkspaceSkillEffect & {
  nonce: number
}

const SHARED_ASSISTANT_PET: ChatKitPetOptions = {
  behavior: 'auto' as const,
  position: {
    pin: 'bottom-right' as const,
    draggable: true,
    persist: true,
    boundsPadding: 16,
    zIndex: 70,
    scale: 1
  }
}

@Injectable()
export class XpertAssistantFacade {
  readonly #router = inject(Router)
  readonly #xpertService = inject(XpertAPIService)
  readonly #selectedWorkspace = injectWorkspace()
  readonly #hostEvents = inject(ViewHostEventBus)

  readonly #petPreference = inject(WorkspacePetPreference).current
  readonly assistantCode = computed(() => {
    const preference = this.#petPreference()
    return preference && preference.visible() !== false ? AssistantCode.XPERT_SHARED : null
  })

  readonly #routeState = toSignal(
    this.#router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      startWith(null),
      map(() => this.readRouteState())
    ),
    { initialValue: this.readRouteState() }
  )
  readonly #xpertWorkspaceCache = signal<Record<string, string | null>>({})
  readonly #workbenchRequestContexts = signal<Record<string, AssistantWorkbenchRequestContext>>({})
  readonly #promptWorkflowRefresh = signal<PromptWorkflowRefreshEvent | null>(null)
  readonly #workspaceSkillRefresh = signal<WorkspaceSkillRefreshEvent | null>(null)
  readonly xpertId = computed(() => this.#routeState().xpertRouteId)
  readonly workspaceId = computed(() => {
    const routeState = this.#routeState()
    const selectedWorkspaceId = this.#selectedWorkspace()?.id ?? null
    const cachedWorkspaceId = routeState.xpertRouteId
      ? (this.#xpertWorkspaceCache()[routeState.xpertRouteId] ?? null)
      : null

    return routeState.workspaceRouteId ?? cachedWorkspaceId ?? (!routeState.xpertRouteId ? selectedWorkspaceId : null)
  })

  readonly context = computed<AssistantContext>(() => {
    return {
      workspaceId: this.workspaceId(),
      xpertId: this.xpertId()
    }
  })
  readonly requestContext = computed(() => this.buildRequestContext(this.context(), this.#workbenchRequestContexts()))
  readonly runtime = injectAssistantChatkitRuntime({
    assistantCode: this.assistantCode,
    requestContext: this.requestContext,
    displayMode: 'pet',
    pet: SHARED_ASSISTANT_PET,
    titleKey: 'XP.Xpert.Assistant',
    titleDefault: 'Assistant',
    onEffect: (event) => {
      this.handleEffect(event as ChatKitEffectEvent)
    }
  })
  readonly assistantId = computed(() => {
    if (!this.runtime.isConfigured()) {
      return null
    }

    return this.runtime.config()?.assistantId ?? null
  })
  readonly control = this.runtime.control
  readonly status = this.runtime.status

  readonly promptWorkflowRefresh = this.#promptWorkflowRefresh.asReadonly()
  readonly workspaceSkillRefresh = this.#workspaceSkillRefresh.asReadonly()

  constructor() {
    this.watchXpertWorkspace()
  }

  emitPromptWorkflowRefresh(effect: ChatKitPromptWorkflowEffect) {
    this.#promptWorkflowRefresh.set({
      ...effect,
      nonce: Date.now()
    })
  }

  emitWorkspaceSkillRefresh(effect: ChatKitWorkspaceSkillEffect) {
    this.#workspaceSkillRefresh.set({
      ...effect,
      nonce: Date.now()
    })
  }

  setWorkbenchContext(key: string, context: AssistantWorkbenchRequestContext | null) {
    const normalizedKey = key.trim()
    if (!normalizedKey || normalizedKey === 'env') {
      return
    }

    this.#workbenchRequestContexts.update((current) => {
      if (!context) {
        if (!current[normalizedKey]) {
          return current
        }
        const next = { ...current }
        delete next[normalizedKey]
        return next
      }

      const normalizedContext = normalizeWorkbenchRequestContext(context)
      return {
        ...current,
        [normalizedKey]: normalizedContext
      }
    })
  }

  handleEffect(event: ChatKitEffectEvent) {
    const citationTarget = getKnowledgebaseCitationTargetFromEffectEvent(event)
    if (citationTarget?.knowledgebaseId && citationTarget.faqId) {
      void this.#router.navigate(['/xpert/knowledges', citationTarget.knowledgebaseId, 'faq'], {
        queryParams: { faqId: citationTarget.faqId }
      })
      return
    }
    if (citationTarget?.knowledgebaseId && citationTarget.wikiPageId) {
      void this.#router.navigate(['/xpert/knowledges', citationTarget.knowledgebaseId, 'wiki'], {
        queryParams: {
          wikiPageId: citationTarget.wikiPageId,
          ...(citationTarget.section ? { section: citationTarget.section } : {})
        }
      })
      return
    }

    const citationEvent = createKnowledgebaseCitationOpenHostEvent(event, {
      hostType: 'agent',
      hostId: this.context().xpertId
    })
    if (citationEvent) {
      this.#hostEvents.publish(citationEvent)
      return
    }

    switch (event.name) {
      case 'refresh_prompt_workflows': {
        const effect = getChatKitPromptWorkflowEffect(event)
        if (!effect) {
          return
        }

        void this.navigateToPromptWorkflows(effect)
        return
      }
      case 'refresh_workspace_skills': {
        const effect = getChatKitWorkspaceSkillEffect(event)
        if (!effect) {
          return
        }

        void this.navigateToWorkspaceSkills(effect)
        return
      }
      default: {
        return
      }
    }
  }

  private watchXpertWorkspace() {
    this.#router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        startWith(null),
        map(() => this.readRouteState().xpertRouteId),
        distinctUntilChanged(),
        switchMap((xpertId) => {
          if (!xpertId || this.#xpertWorkspaceCache()[xpertId] !== undefined) {
            return EMPTY
          }

          return this.#xpertService.getTeam(xpertId).pipe(
            map((team: { workspaceId?: string | null }) => ({
              xpertId,
              workspaceId: team.workspaceId ?? null
            }))
          )
        }),
        takeUntilDestroyed()
      )
      .subscribe({
        next: ({ xpertId, workspaceId }) => {
          this.#xpertWorkspaceCache.update((cache) => ({
            ...cache,
            [xpertId]: workspaceId
          }))
        }
      })
  }

  private async navigateToPromptWorkflows(effect: ChatKitPromptWorkflowEffect) {
    try {
      await this.#router.navigate(['/xpert/w', effect.workspaceId, 'prompt-workflows'])
    } finally {
      this.emitPromptWorkflowRefresh(effect)
    }
  }

  private async navigateToWorkspaceSkills(effect: ChatKitWorkspaceSkillEffect) {
    try {
      await this.#router.navigate(['/xpert/w', effect.workspaceId, 'skills'])
    } finally {
      this.emitWorkspaceSkillRefresh(effect)
    }
  }

  private readRouteState(): AssistantRouteState {
    const url = this.#router.url.split('?')[0]
    const workspaceMatch = url.match(/^\/xpert\/w\/([^/]+)/)
    const xpertMatch = url.match(/^\/xpert\/x\/([^/]+)\/agents(?:\/|$)/)

    return {
      workspaceRouteId: workspaceMatch?.[1] ?? null,
      xpertRouteId: xpertMatch?.[1] ?? null
    }
  }

  private buildRequestContext(
    context: AssistantContext,
    workbenchRequestContexts: Record<string, AssistantWorkbenchRequestContext> = {}
  ): Record<string, unknown> {
    const requestContext: Record<string, unknown> = {}
    const env: Record<string, string> = {}

    for (const workbenchContext of Object.values(workbenchRequestContexts)) {
      if (workbenchContext?.env) {
        Object.assign(env, workbenchContext.env)
      }
    }

    if (context.workspaceId) {
      env['workspaceId'] = context.workspaceId
    }
    if (context.xpertId) {
      env['xpertId'] = context.xpertId
    }

    if (Object.keys(env).length) {
      requestContext['env'] = env
    }

    for (const [key, workbenchContext] of Object.entries(workbenchRequestContexts)) {
      if (key === 'env' || !workbenchContext?.context || !Object.keys(workbenchContext.context).length) {
        continue
      }

      requestContext[key] = workbenchContext.context
    }

    return requestContext
  }
}

function normalizeWorkbenchRequestContext(context: AssistantWorkbenchRequestContext): AssistantWorkbenchRequestContext {
  const env = context.env ? normalizeEnv(context.env) : undefined
  const structured = isRecord(context.context) ? context.context : undefined

  return {
    ...(env && Object.keys(env).length ? { env } : {}),
    ...(structured ? { context: structured } : {})
  }
}

function normalizeEnv(env: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(env)
      .map(([key, value]) => [key, typeof value === 'string' ? value.trim() : ''] as const)
      .filter((entry): entry is readonly [string, string] => Boolean(entry[1]))
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

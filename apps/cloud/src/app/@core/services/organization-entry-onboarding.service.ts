import { HttpClient, HttpErrorResponse } from '@angular/common/http'
import { inject, Injectable, signal } from '@angular/core'
import { firstValueFrom } from 'rxjs'
import type {
  DeferEntryOnboardingTask,
  MenuOnboardingProgress,
  OnboardingApplicationIdentity,
  OrganizationApplicationOnboardingProgress,
  OrganizationOnboardingContext,
  PersonalBosiOnboardingProgress,
  PersonalEntryOnboardingProgress
} from '@xpert-ai/contracts'
import { RequestScopeLevel } from '@xpert-ai/contracts'
import { API_PREFIX, Store } from '../state'

function sameMenu(a: MenuOnboardingProgress, b: MenuOnboardingProgress) {
  return a.status === b.status && a.currentStep === b.currentStep && a.deferred === b.deferred
}

/** Serializes private drafts and ignores responses belonging to a departed user/organization. */
@Injectable({ providedIn: 'root' })
export class OrganizationEntryOnboardingService {
  readonly #http = inject(HttpClient)
  readonly #store = inject(Store)
  readonly #url = `${API_PREFIX}/organization-onboarding`
  readonly context = signal<OrganizationOnboardingContext | null>(null)
  #key: string | null = null
  #load: Promise<OrganizationOnboardingContext | null> | null = null
  #writes: Promise<void> = Promise.resolve()
  #generation = 0

  scopeKey() {
    const scope = this.#store.activeScope,
      user = this.#store.user
    return user?.id && scope?.level === RequestScopeLevel.ORGANIZATION
      ? JSON.stringify([user.tenantId, scope.organizationId, user.id])
      : null
  }

  async refresh(force = false) {
    const key = this.scopeKey()
    if (key !== this.#key) {
      this.#key = key
      this.#generation++
      this.#load = null
      this.context.set(null)
    }
    if (!key) return null
    if (this.#load) return this.#load
    if (!force && this.context()) return this.context()
    const generation = this.#generation
    const operation = firstValueFrom(this.#http.get<OrganizationOnboardingContext>(this.#url))
      .then((context) => {
        if (key !== this.scopeKey() || generation !== this.#generation) return null
        if (context.organization.id !== this.#store.organizationId) return null
        // A read started before a save may finish afterwards. Preserve the newer revisions.
        const current = this.context()
        if (current?.personal.revision > context.personal.revision) context.personal = current.personal
        if (context.canManageApplications && current?.applications?.revision > context.applications?.revision)
          context.applications = current.applications
        this.context.set(context)
        return context
      })
      .finally(() => {
        if (generation === this.#generation) this.#load = null
      })
    this.#load = operation
    return operation
  }

  private enqueue<T>(
    write: (context: OrganizationOnboardingContext, key: string, generation: number) => Promise<T>,
    canRetry?: (previous: OrganizationOnboardingContext, current: OrganizationOnboardingContext) => boolean
  ) {
    const key = this.scopeKey()
    const generation = this.#generation
    const active = () => key && key === this.scopeKey() && key === this.#key && generation === this.#generation
    const operation = this.#writes.then(async () => {
      for (let attempt = 0; ; attempt++) {
        const context = this.context()
        if (!active() || !context) throw new Error('Onboarding scope changed')
        try {
          const result = await write(context, key, generation)
          if (!active()) throw new Error('Onboarding scope changed')
          return result
        } catch (error) {
          if (!(error instanceof HttpErrorResponse) || error.status !== 409 || !active()) throw error
          const current = await this.refresh(true)
          if (attempt || !active() || !current || !canRetry?.(context, current)) throw error
        }
      }
    })
    this.#writes = operation.then(
      () => undefined,
      () => undefined
    )
    return operation
  }

  private update(
    context: OrganizationOnboardingContext,
    value: Partial<OrganizationOnboardingContext>,
    key: string,
    generation: number
  ) {
    if (
      generation === this.#generation &&
      key === this.scopeKey() &&
      this.context()?.organization.id === context.organization.id &&
      this.#key === key
    )
      this.context.update((current) => (current ? { ...current, ...value } : current))
  }

  saveApplications(
    selectedApplications: OnboardingApplicationIdentity[],
    currentApplication: OnboardingApplicationIdentity | null
  ) {
    return this.enqueue(async (context, key, generation) => {
      const progress = await firstValueFrom(
        this.#http.put<OrganizationApplicationOnboardingProgress>(`${this.#url}/progress`, {
          revision: context.applications.revision,
          selectedApplications,
          currentApplication
        })
      )
      this.update(context, { applications: progress }, key, generation)
      return progress
    })
  }

  completeApplications() {
    return this.enqueue(async (context, key, generation) => {
      const progress = await firstValueFrom(
        this.#http.post<OrganizationApplicationOnboardingProgress>(`${this.#url}/complete`, {
          revision: context.applications.revision
        })
      )
      this.update(context, { applications: progress }, key, generation)
    })
  }

  saveBosi(progress: PersonalBosiOnboardingProgress) {
    return this.savePersonal({ task: 'bosi', progress })
  }
  saveMenu(progress: MenuOnboardingProgress) {
    return this.savePersonal({ task: 'menu', progress })
  }

  private savePersonal(
    change:
      | { task: 'bosi'; progress: PersonalBosiOnboardingProgress }
      | { task: 'menu'; progress: MenuOnboardingProgress }
  ) {
    const satisfied = (menu: MenuOnboardingProgress) =>
      change.task === 'menu' && (menu.status === 'completed' || sameMenu(menu, change.progress))
    return this.enqueue(
      async (context, key, generation) => {
        if (satisfied(context.personal.menu)) return
        const personal = await firstValueFrom(
          this.#http.put<PersonalEntryOnboardingProgress>(`${this.#url}/personal`, {
            ...change,
            revision: context.personal.revision
          })
        )
        this.update(context, { personal }, key, generation)
      },
      (previous, current) =>
        // Other personal tasks share the revision. Never overwrite a different menu change from another tab.
        change.task === 'menu' &&
        current.personal.revision > previous.personal.revision &&
        (satisfied(current.personal.menu) || sameMenu(previous.personal.menu, current.personal.menu))
    )
  }

  defer(task: DeferEntryOnboardingTask, deferred = true) {
    return this.enqueue(async (context, key, generation) => {
      const personal = await firstValueFrom(
        this.#http.post<PersonalEntryOnboardingProgress>(`${this.#url}/defer`, { task, deferred })
      )
      this.update(context, { personal }, key, generation)
    })
  }
}

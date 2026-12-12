import { HttpErrorResponse } from '@angular/common/http'
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  output,
  signal,
  untracked
} from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { ZardButtonComponent } from '@xpert-ai/headless-ui'
import type { BosiOnboardingStep, BosiSetup, PersonalBosiOnboardingProgress } from '@xpert-ai/contracts'
import { Store, getErrorMessage } from '@cloud/app/@core'
import { BosiService } from '@cloud/app/@core/services/bosi.service'
import { AssistantCapabilitiesComponent } from '../assistant-creation/assistant-capabilities.component'
import { BosiConnectionsComponent } from './bosi-connections.component'

export type BosiOnboardingResult = { assistantId: string; threadId: string | null }
export function isBosiRestartError(error: unknown) {
  return error instanceof HttpErrorResponse && (error.status === 0 || error.status === 409 || error.status >= 500)
}
@Component({
  selector: 'xp-bosi-onboarding',
  standalone: true,
  imports: [TranslateModule, ZardButtonComponent, AssistantCapabilitiesComponent, BosiConnectionsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './bosi-onboarding.component.html',
  host: { class: 'block h-full overflow-y-auto' }
})
export class BosiOnboardingComponent {
  readonly completed = output<BosiOnboardingResult>()
  readonly draft = input<PersonalBosiOnboardingProgress | null>(null)
  readonly saveDraft = input<((progress: PersonalBosiOnboardingProgress) => Promise<void>) | null>(null)
  private readonly api = inject(BosiService)
  private readonly store = inject(Store)
  private readonly translate = inject(TranslateService)
  private readonly destroy = inject(DestroyRef)
  private readonly organization = toSignal(this.store.selectOrganizationId())
  private readonly user = toSignal(this.store.user$)
  readonly scope = computed(() => JSON.stringify([this.user()?.id, this.organization()]))
  readonly step = signal<'loading' | 'intro' | 'services' | 'capabilities' | 'creating'>('loading')
  readonly setup = signal<BosiSetup | null>(null)
  readonly selected = signal<string[]>([])
  readonly modelId = signal('')
  readonly busy = signal(false)
  readonly restarting = signal(false)
  readonly error = signal('')
  readonly unavailable = computed(() => {
    const result: { [key: string]: string } = {}
    for (const item of this.setup()?.capabilities ?? [])
      if (item.supportedClients && !item.supportedClients.includes('web'))
        result[item.key] = this.translate.instant('XP.AssistantCreate.DesktopOnly')
      else if (!item.available) result[item.key] = item.reason || this.translate.instant('XP.BosiSetup.Unavailable')
    return result
  })
  readonly canCreate = computed(
    () =>
      !this.busy() &&
      !this.error() &&
      !!this.setup()?.setup?.canInstall &&
      !!this.setup()?.setup?.models.some((item) => item.id === this.modelId())
  )
  private epoch = 0
  private selectionRevision = 0
  constructor() {
    effect(() => {
      this.scope()
      untracked(() => {
        this.epoch++
        this.selectionRevision++
        this.setup.set(null)
        this.selected.set([])
        this.modelId.set('')
        void this.load()
      })
    })
    this.destroy.onDestroy(() => this.epoch++)
  }
  private current(epoch: number) {
    return epoch === this.epoch && !this.destroy.destroyed
  }
  private async available<T>(operation: () => Promise<T>, epoch: number): Promise<T | undefined> {
    while (this.current(epoch)) {
      try {
        const result = await operation()
        if (this.current(epoch)) this.restarting.set(false)
        return result
      } catch (error) {
        if (!this.current(epoch)) return
        if (!isBosiRestartError(error)) throw error
        this.restarting.set(true)
        await new Promise((resolve) => setTimeout(resolve, 2000))
      }
    }
    return undefined
  }
  async load() {
    if (!this.organization() || !this.user()?.id) return
    const epoch = this.epoch
    this.busy.set(true)
    this.error.set('')
    this.step.set('loading')
    try {
      const setup = await this.available(() => this.api.setup(), epoch)
      if (!setup || !this.current(epoch)) return
      this.setup.set(setup)
      if (setup.assistantId) {
        await this.finish(setup, epoch)
        return
      }
      const selected = setup.progress?.capabilities ?? this.draft()?.capabilities ?? []
      this.selected.set(selected)
      const checked = await this.available(() => this.api.setup(selected), epoch)
      if (!checked || !this.current(epoch)) return
      this.setup.set(checked)
      this.modelId.set(
        setup.progress?.modelId ??
          this.draft()?.modelId ??
          checked.setup?.defaultModelId ??
          checked.setup?.models[0]?.id ??
          ''
      )
      this.step.set(setup.progress ? 'capabilities' : (this.draft()?.step ?? 'intro'))
    } catch (error) {
      if (this.current(epoch)) this.error.set(getErrorMessage(error))
    } finally {
      if (this.current(epoch)) this.busy.set(false)
    }
  }
  async continueToCapabilities() {
    this.step.set('capabilities')
    await this.select(this.selected())
  }
  async select(keys: string[]) {
    if (this.busy() || this.setup()?.progress) return
    const options = this.setup()?.capabilities ?? []
    if (keys.some((key) => !options.some((item) => item.key === key && item.available && !item.enabled))) return
    const epoch = this.epoch,
      revision = ++this.selectionRevision
    this.selected.set(keys)
    this.busy.set(true)
    this.error.set('')
    try {
      const setup = await this.available(() => this.api.setup(keys), epoch)
      if (!setup || !this.current(epoch) || revision !== this.selectionRevision) return
      this.setup.set(setup)
      if (!setup.setup?.models.some((item) => item.id === this.modelId()))
        this.modelId.set(setup.setup?.defaultModelId ?? setup.setup?.models[0]?.id ?? '')
      await this.persistDraft()
    } catch (error) {
      if (this.current(epoch)) this.error.set(getErrorMessage(error))
    } finally {
      if (this.current(epoch) && revision === this.selectionRevision) this.busy.set(false)
    }
  }
  async create() {
    if (!this.canCreate()) return
    const epoch = this.epoch
    this.busy.set(true)
    this.error.set('')
    this.step.set('creating')
    try {
      await this.persistDraft('capabilities')
      const setup = await this.available(() => this.api.create(this.selected(), this.modelId()), epoch)
      if (setup && this.current(epoch)) {
        this.setup.set(setup)
        await this.finish(setup, epoch)
      }
    } catch (error) {
      if (this.current(epoch)) this.error.set(getErrorMessage(error))
    } finally {
      if (this.current(epoch)) this.busy.set(false)
    }
  }
  async goTo(step: BosiOnboardingStep) {
    if (this.busy()) return
    const epoch = this.epoch
    this.error.set('')
    this.busy.set(true)
    try {
      await this.persistDraft(step)
      if (this.current(epoch)) this.step.set(step)
    } catch (error) {
      if (this.current(epoch)) this.error.set(getErrorMessage(error))
    } finally {
      if (this.current(epoch)) this.busy.set(false)
    }
  }

  async selectModel(modelId: string) {
    if (this.busy() || this.setup()?.progress) return
    const epoch = this.epoch
    this.busy.set(true)
    this.error.set('')
    this.modelId.set(modelId)
    try {
      await this.persistDraft('capabilities')
    } catch (error) {
      if (this.current(epoch)) this.error.set(getErrorMessage(error))
    } finally {
      if (this.current(epoch)) this.busy.set(false)
    }
  }

  private persistDraft(step?: BosiOnboardingStep) {
    const current = this.step()
    return this.saveDraft()?.({
      step: step ?? (current === 'intro' || current === 'services' ? current : 'capabilities'),
      capabilities: [...this.selected()],
      modelId: this.modelId() || null,
      deferred: false
    })
  }
  private async finish(setup: BosiSetup, epoch: number) {
    this.step.set('creating')
    const welcoming = setup.progress && setup.progress.phase !== 'ready'
    const ready = welcoming ? await this.available(() => this.api.welcome(), epoch) : setup
    if (ready?.assistantId && this.current(epoch))
      this.completed.emit({
        assistantId: ready.assistantId,
        threadId: welcoming ? (ready.progress?.threadId ?? null) : null
      })
  }
}

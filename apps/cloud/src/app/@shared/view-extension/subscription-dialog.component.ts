import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'
import { FormControl, ReactiveFormsModule } from '@angular/forms'
import { DatePipe } from '@angular/common'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import {
  XpDialogFrameImports,
  ZardButtonComponent,
  ZardCheckboxComponent,
  ZardIconComponent,
  ZardInputDirective
} from '@xpert-ai/headless-ui'
import {
  EventSubscriptionService,
  EventSubscriptionTarget,
  EventStatus,
  EventTeam
} from '../../@core/services/event-subscription.service'

export type EventSubscriptionDialogData = {
  target: EventSubscriptionTarget
  isCurrent: () => boolean
}

@Component({
  selector: 'xp-event-subscription-dialog',
  standalone: true,
  imports: [
    TranslateModule,
    ReactiveFormsModule,
    DatePipe,
    ...XpDialogFrameImports,
    ZardButtonComponent,
    ZardCheckboxComponent,
    ZardIconComponent,
    ZardInputDirective
  ],
  templateUrl: './subscription-dialog.component.html'
})
export class SubscriptionDialog implements OnInit {
  private readonly data = inject<EventSubscriptionDialogData>(DIALOG_DATA)
  private readonly api = inject(EventSubscriptionService)
  private readonly dialog = inject<DialogRef<boolean>>(DialogRef)
  private readonly destroy = inject(DestroyRef)
  private readonly goal = inject(TranslateService).instant('EventConsent.Goal')
  private readonly isCurrent = () => !this.destroy.destroyed && this.data.isCurrent()
  private version = 0

  readonly target = this.data.target
  readonly current = signal<EventStatus | null>(null)
  readonly teams = signal<{ id: string; title: string }[]>([])
  readonly team = signal<EventTeam | null>(null)
  readonly loading = signal(true)
  readonly saving = signal(false)
  readonly warning = signal(false)
  readonly done = signal(false)
  readonly group = new FormControl('', { nonNullable: true })
  readonly objective = new FormControl<string>(this.goal, { nonNullable: true })
  readonly consent = new FormControl(false, { nonNullable: true })
  readonly roles = signal<{ id: string; name: string; selected: FormControl<boolean> }[]>([])

  constructor() {
    this.group.valueChanges.pipe(takeUntilDestroyed()).subscribe((id) => void this.select(id))
    this.objective.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => this.consent.reset())
  }

  ngOnInit() {
    void this.load()
  }

  close() {
    if (!this.saving()) this.dialog.close(this.done() && this.isCurrent())
  }

  get active() {
    return this.current()?.state === 'enabled'
  }
  get recipients() {
    return this.roles()
      .filter((role) => role.selected.value)
      .map((role) => role.id)
  }
  get people() {
    return this.team()
      ?.members.filter((m) => m.kind === 'user')
      .map((m) => m.name)
      .join(' · ')
  }
  member(id?: string) {
    return this.team()?.members.find((m) => m.id === id)?.name
  }

  async load(status?: EventStatus) {
    if (this.saving() || this.done()) return
    const version = ++this.version
    this.loading.set(true)
    this.warning.set(!!status)
    this.consent.reset()
    this.current.set(null)
    this.team.set(null)
    this.teams.set([])
    this.roles.set([])
    this.group.reset('', { emitEvent: false })
    try {
      if (!this.isCurrent()) throw new Error('scope_changed')
      const latest = status ?? (await this.api.status(this.target))
      if (version !== this.version || !this.isCurrent()) return
      this.current.set(latest)
      if (!this.target.group) return
      this.active ? this.group.disable({ emitEvent: false }) : this.group.enable({ emitEvent: false })
      const options = await this.api.teams(this.target)
      if (version !== this.version || !this.isCurrent()) return
      this.teams.set(options)
      const prior = latest.group?.groupId ?? this.target.groupId
      const id = options.find((o) => o.id === prior)?.id ?? (!this.active && options.length === 1 ? options[0].id : '')
      this.group.setValue(id, { emitEvent: false })
      if (id) await this.select(id)
    } catch {
      if (version === this.version) this.warning.set(true)
    } finally {
      if (version === this.version) this.loading.set(false)
    }
  }

  private async select(id: string) {
    if (this.saving() || this.done()) return
    const version = ++this.version
    this.consent.reset()
    this.team.set(null)
    this.roles.set([])
    this.loading.set(false)
    if (!id || !this.teams().some((option) => option.id === id) || !this.isCurrent()) return
    this.loading.set(true)
    try {
      const team = await this.api.preview(id)
      if (version !== this.version || !this.isCurrent()) return
      const prior = this.current()?.group
      const saved = prior?.groupId === id ? prior : undefined
      this.objective.reset(saved?.objective ?? this.goal)
      this.team.set(team)
      this.roles.set(
        team.members
          .filter((m) => m.kind === 'assistant' && !m.lead)
          .map(({ id, name }) => ({
            id,
            name,
            selected: new FormControl(saved?.recipients?.includes(id) ?? true, { nonNullable: true })
          }))
      )
    } catch {
      if (version === this.version) this.warning.set(true)
    } finally {
      if (version === this.version) this.loading.set(false)
    }
  }

  get invalid() {
    return (
      this.loading() ||
      this.saving() ||
      this.done() ||
      !this.isCurrent() ||
      !this.current() ||
      !this.consent.value ||
      (!this.active &&
        this.target.group &&
        (!this.team()?.audience ||
          !this.objective.value.trim() ||
          this.objective.value.trim().length > 400 ||
          !this.recipients.length ||
          this.recipients.length > 16))
    )
  }

  async save() {
    const old = this.current()
    if (!old || this.invalid) return
    const team = this.team()
    const grant =
      !this.active && this.target.group && team
        ? {
            groupId: this.group.value,
            audience: team.audience,
            recipients: this.recipients,
            objective: this.objective.value.trim()
          }
        : undefined
    this.consent.reset()
    this.saving.set(true)
    this.warning.set(false)
    this.dialog.disableClose = true
    let unconfirmed: EventStatus | undefined
    try {
      const result = await this.api.apply(this.target, old, grant, this.isCurrent)
      if (!this.isCurrent()) return
      if (result.confirmed) {
        this.current.set(result.status)
        this.done.set(true)
      } else {
        unconfirmed = result.status
      }
    } catch {
      this.current.set(null)
      this.warning.set(true)
    } finally {
      this.dialog.disableClose = this.done()
      this.saving.set(false)
      if (!this.isCurrent()) this.close()
    }
    if (unconfirmed) await this.load(unconfirmed)
  }
}

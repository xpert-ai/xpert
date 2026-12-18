import { Injectable, inject } from '@angular/core'
import { HttpClient } from '@angular/common/http'
import { firstValueFrom, Observable, timeout } from 'rxjs'
import { API_PREFIX } from '../state/constants/app.constants'
import { injectApiBaseUrl } from '../providers/url'

export type EventSubscriptionTarget = {
  adapter: string
  sourceBindingRef: string
  group: boolean
  label: string
  plugin: string
  assistant: string
  project?: string
  groupId?: string
}
export type EventTeam = {
  audience: string
  members: { id: string; name: string; lead: boolean; kind: 'user' | 'assistant' }[]
}
export type EventStatus = {
  state: 'draft' | 'configuring' | 'enabled' | 'paused' | 'revoked'
  revision: number
  bindingId?: string
  capture?: boolean
  received?: number
  group?: {
    groupId: string
    revision: number
    objective: string
    audience?: string
    recipients?: string[]
    history?: { at: string; reason: string; recipient?: string; action: string }[]
  }
}

export type EventGrant = {
  groupId: string
  audience: string
  recipients: string[]
  objective: string
}

// A stalled request must release the dialog without replaying either write.
function response<T>(request: Observable<T>) {
  return firstValueFrom(request.pipe(timeout(30_000)))
}

function confirmedGroup(actual: EventStatus, binding: EventStatus, grant: EventGrant) {
  const group = actual.group
  return (
    actual.state === 'enabled' &&
    actual.capture === true &&
    actual.bindingId === binding.bindingId &&
    actual.revision === binding.revision &&
    group?.revision === binding.revision &&
    group.groupId === grant.groupId &&
    group.audience === grant.audience &&
    group.objective === grant.objective &&
    group.recipients?.length === grant.recipients.length &&
    group.recipients.every((id, index) => id === grant.recipients[index])
  )
}

@Injectable({ providedIn: 'root' })
export class EventSubscriptionService {
  private readonly http = inject(HttpClient)
  private readonly base = injectApiBaseUrl() + API_PREFIX
  private source(t: EventSubscriptionTarget) {
    return { plugin: t.plugin, adapter: t.adapter, sourceBindingRef: t.sourceBindingRef }
  }
  status(t: EventSubscriptionTarget) {
    return response(
      this.http.post<EventStatus>(
        this.base + '/agent-event/assistants/' + encodeURIComponent(t.assistant) + '/subscription',
        this.source(t)
      )
    )
  }
  teams(t: EventSubscriptionTarget) {
    return response(
      this.http.get<{ id: string; title: string }[]>(
        this.base + '/ai/groups/event-teams/' + encodeURIComponent(t.assistant)
      )
    )
  }
  preview(id: string) {
    return response(this.http.get<EventTeam>(this.base + '/ai/groups/' + encodeURIComponent(id) + '/event-team'))
  }
  private change(t: EventSubscriptionTarget, rev: number, enabled: boolean) {
    return response(
      this.http.post<EventStatus>(
        this.base + '/agent-event/assistants/' + encodeURIComponent(t.assistant) + '/bindings',
        {
          ...this.source(t),
          expectedRevision: rev,
          enabled,
          projectId: t.project
        }
      )
    )
  }
  private route(bindingId: string, revision: number, grant: EventGrant) {
    const { groupId, ...consent } = grant
    return response(
      this.http.post<{ state: string; revision: number }>(
        this.base + '/ai/groups/' + encodeURIComponent(groupId) + '/event-bindings/' + encodeURIComponent(bindingId),
        { revision, ...consent, shareWithGroup: true }
      )
    )
  }

  async apply(
    target: EventSubscriptionTarget,
    old: EventStatus,
    grant: EventGrant | undefined,
    isCurrent: () => boolean
  ) {
    const enabled = old.state !== 'enabled'
    if (!isCurrent() || (enabled && target.group) !== !!grant) throw new Error('invalid_consent')
    let binding: EventStatus | undefined
    try {
      const next = await this.change(target, old.revision, enabled)
      if (
        isCurrent() &&
        next?.bindingId &&
        (!old.bindingId || old.bindingId === next.bindingId) &&
        next.revision === old.revision + 1 &&
        next.state === (enabled ? 'enabled' : 'paused')
      ) {
        if (!grant) return { confirmed: true, status: next }
        binding = next
        const receipt = await this.route(next.bindingId, next.revision, grant)
        if (isCurrent() && receipt?.state === 'enabled' && receipt.revision === next.revision) {
          return { confirmed: true, status: next }
        }
      }
    } catch {
      // A timed-out grant can still commit, including in another tab. Only read back this generation.
    }
    if (!isCurrent()) throw new Error('scope_changed')
    const status = await this.status(target)
    return { confirmed: isCurrent() && !!binding && !!grant && confirmedGroup(status, binding, grant), status }
  }
}

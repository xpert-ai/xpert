import { HttpBackend, HttpClient, HttpHeaders, HttpRequest } from '@angular/common/http'
import { Injectable, inject, signal } from '@angular/core'
import { Subject, exhaustMap, firstValueFrom, map, switchMap, takeUntil, tap, throwError, timer } from 'rxjs'
import { z } from 'zod/v3'
import { injectApiBaseUrl } from '../providers/url'
import { API_PREFIX } from '../state'

import type { IXpertProject, IXpertProjectActivity } from '@xpert-ai/contracts'

interface Overview {
  project: IXpertProject
  tasks: { total: number }
  automations: { total: number }
  activities: IXpertProjectActivity[]
  views: unknown
}

function overviewSummary(result: Overview) {
  return {
    project: result.project,
    taskTotal: result.tasks.total,
    automationTotal: result.automations.total,
    activities: result.activities
  }
}

// These identifiers are interpolated into API path segments. Only the server chooses the grants.
const identifier = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/)
const sessionSchema = z.object({
  client_secret: z.string().regex(/^cs-x-[a-f0-9]{64}$/)
})
const accessSchema = z.object({
  allowedActions: z.array(identifier).default([]),
  views: z.array(
    z.object({
      slot: identifier,
      viewKey: identifier,
      readActions: z.array(identifier).default([])
    })
  )
})
type Session = z.infer<typeof sessionSchema> & z.infer<typeof accessSchema> & { projectId: string }

// The route-scoped View client bypasses the signed-in user's interceptors and stored credentials.
@Injectable()
export class PublicProjectSessionService {
  private readonly backend = inject(HttpBackend)
  private readonly anonymous = new HttpClient(this.backend)
  private readonly api = injectApiBaseUrl() + API_PREFIX
  private session?: Session
  private readonly closed = new Subject<void>()
  readonly unavailable = signal(false)

  readonly allowedActions = signal<string[]>([])
  readonly views = signal<Session['views']>([])

  // Refresh in memory without reloading already mounted Views. Navigation cancels both the request and the timer.
  start(projectId: string, refresh?: (summary: ReturnType<typeof overviewSummary>) => void) {
    this.close(false)
    const period = 9 * 60_000
    return firstValueFrom(
      this.open(projectId).pipe(
        tap(() => {
          timer(period, period)
            .pipe(
              exhaustMap(() => this.open(projectId)),
              takeUntil(this.closed)
            )
            .subscribe({ next: ({ overview }) => refresh?.(overview), error: () => this.close() })
        }),
        map(({ overview }) => overview)
      )
    )
  }

  open(projectId: string) {
    if (!z.string().uuid().safeParse(projectId).success) return throwError(() => new Error('Invalid project'))
    const projects = this.api + '/xpert-project'
    return this.anonymous.post<unknown>(projects + '/' + projectId + '/session', {}).pipe(
      switchMap((value) => {
        const { client_secret } = sessionSchema.parse(value)
        return this.anonymous
          .get<Overview>(projects + '/overview', {
            params: { projectId },
            headers: { Authorization: 'Bearer ' + client_secret }
          })
          .pipe(
            map((result) => {
              const { views, allowedActions } = accessSchema.parse(result)
              if (result.project.id !== projectId || (this.session && this.session.projectId !== projectId)) {
                throw new Error('Project changed')
              }
              this.session = { client_secret, projectId, views, allowedActions }
              this.allowedActions.set(allowedActions)
              this.views.set(views)
              return { views, overview: overviewSummary(result) }
            })
          )
      }),
      takeUntil(this.closed)
    )
  }

  close(unavailable = true) {
    this.session = undefined
    this.views.set([])
    this.allowedActions.set([])
    this.unavailable.set(unavailable)
    this.closed.next()
  }

  handle(req: HttpRequest<unknown>) {
    const session = this.session
    const host = this.api + '/view-hosts/project/' + session?.projectId
    if (!session) return throwError(() => new Error('Read-only project'))
    // ProjectApi uses relative API paths. Bind the approved read to the configured backend only.
    const conversations = '/xpert-project/' + session.projectId + '/conversations'
    const path = req.urlWithParams.slice(API_PREFIX.length)
    const parts = path.slice(conversations.length).split('/')
    const transcript =
      parts.length === 3 && parts[0] === '' && z.string().uuid().safeParse(parts[1]).success && parts[2] === 'messages'
    const conversationRead =
      session.allowedActions.includes('conversation.read') &&
      req.method === 'GET' &&
      req.urlWithParams.startsWith(API_PREFIX + conversations) &&
      (path === conversations || transcript)
    const allowed = session.views.some(({ slot, viewKey, readActions }) => {
      const view = host + '/views/' + viewKey
      if (req.method === 'POST') return readActions.some((key) => req.urlWithParams === view + '/actions/' + key)
      if (req.method !== 'GET') return false
      if (req.url === view + '/data')
        return (
          req.params.keys().every((key) => key === 'parameters') && (req.params.getAll('parameters')?.length ?? 0) <= 1
        )
      return (
        req.urlWithParams === host + '/slots/' + slot + '/views' ||
        req.urlWithParams === view + '/remote-component/entry'
      )
    })
    if (!conversationRead && !allowed) return throwError(() => new Error('Read-only project'))

    const headers = new HttpHeaders({ Authorization: 'Bearer ' + session.client_secret })
    return this.backend
      .handle(req.clone({ headers, url: conversationRead ? this.api + path : req.url, withCredentials: false }))
      .pipe(
        takeUntil(this.closed),
        tap({
          error: (error) => {
            if (this.session === session && [401, 403].includes(error.status)) this.close()
          }
        })
      )
  }
}

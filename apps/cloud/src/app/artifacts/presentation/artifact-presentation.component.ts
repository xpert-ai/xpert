import { createSecureUuid } from '@xpert-ai/plugin-sdk/browser'
import { DOCUMENT } from '@angular/common'
import { HttpErrorResponse } from '@angular/common/http'
import { RouterLink } from '@angular/router'
import { Component, DestroyRef, ElementRef, NgZone, effect, inject, input, signal, viewChild } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { DomSanitizer, SafeHtml } from '@angular/platform-browser'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { firstValueFrom, map, Subject, takeUntil } from 'rxjs'
import type { ArtifactPresentation } from '@xpert-ai/contracts'
import { XpThemeService } from '@xpert-ai/headless-ui'
import { ArtifactPresentationService } from '@cloud/app/@core/services/artifact-presentation.service'
import { createRemoteTheme } from '@cloud/app/@shared/view-extension/renderers/remote-component-theme'
import { isolatePresentationHtml, presentationMessage } from './presentation-bridge'

@Component({
  standalone: true,
  selector: 'xp-artifact-presentation',
  imports: [TranslateModule, RouterLink],
  host: { class: 'block h-full w-full min-h-0' },
  template: `
    @let viewer = entry();
    @if (signIn()) {
      <section class="flex h-full items-center justify-center p-6">
        <a routerLink="/auth/login" [queryParams]="{ returnUrl: '/artifacts/snapshot/' + slug() }" class="underline">
          {{ 'ConversationShare.Login' | translate: { Default: 'Sign in' } }}
        </a>
      </section>
    } @else if (error()) {
      <section class="flex h-full flex-col items-center justify-center gap-4 p-6 text-center" role="alert">
        <h1 class="text-lg font-semibold">
          {{ 'ArtifactShareAuth.Unavailable' | translate: { Default: 'This shared artifact is unavailable' } }}
        </h1>
        <p class="max-w-lg text-sm text-text-secondary">
          {{
            (supportUnavailable()
              ? 'ArtifactPresentation.SupportUnavailableHint'
              : 'ArtifactPresentation.UnavailableHint'
            ) | translate: { Default: 'The published version or your access may have changed. Reopen to check again.' }
          }}
        </p>
        <button
          type="button"
          class="rounded-lg border border-border bg-components-card-bg px-4 py-2"
          (click)="reload()"
        >
          {{ 'ArtifactPresentation.Reopen' | translate: { Default: 'Reopen shared page' } }}
        </button>
      </section>
    } @else if (viewer?.allowDownloads) {
      <iframe
        #frame
        class="block h-full w-full border-0"
        sandbox="allow-scripts allow-downloads"
        [title]="title()"
        [srcdoc]="viewer.html"
      ></iframe>
    } @else if (viewer) {
      <iframe
        #frame
        class="block h-full w-full border-0"
        sandbox="allow-scripts"
        [title]="title()"
        [srcdoc]="viewer.html"
      ></iframe>
    } @else {
      <div role="status" class="flex h-full items-center justify-center gap-3 text-text-secondary">
        <span class="size-5 animate-spin rounded-full border-2 border-current border-r-transparent"></span>
        {{ 'ArtifactShareAuth.Authorizing' | translate: { Default: 'Checking access…' } }}
      </div>
    }
  `
})
export class ArtifactPresentationComponent {
  readonly library = input(false)
  readonly snapshot = input(false)
  readonly tokenAccess = input(false)
  readonly accessToken = input('')
  readonly signIn = signal(false)
  readonly slug = input.required<string>()
  readonly frame = viewChild<ElementRef<HTMLIFrameElement>>('frame')
  readonly entry = signal<{ html: SafeHtml; allowDownloads: boolean } | null>(null)
  readonly supportUnavailable = signal(false)
  readonly error = signal(false)
  readonly title = signal('')
  private readonly api = inject(ArtifactPresentationService)
  private readonly zone = inject(NgZone)
  private readonly sanitizer = inject(DomSanitizer)
  private readonly document = inject(DOCUMENT)
  private readonly translate = inject(TranslateService)
  private readonly theme = inject(XpThemeService)
  private readonly ready = signal(false)
  private readonly locale = toSignal(this.translate.onLangChange.pipe(map((event) => event.lang)), {
    initialValue: this.translate.currentLang || 'en-US'
  })
  private readonly cancelled = new Subject<void>()
  private presentation: ArtifactPresentation | null = null
  private sequence = 0
  private instanceId = ''
  private activeSlug = ''
  private inFlight = 0
  private expiryTimer?: ReturnType<typeof setTimeout>
  private refreshTimer?: ReturnType<typeof setTimeout>

  constructor() {
    effect(() => {
      const slug = this.slug()
      void this.load(slug)
    })
    effect(() => {
      if (this.ready()) this.initialize()
    })
    const listener = (event: MessageEvent<unknown>) => {
      void this.receive(event)
    }
    this.document.defaultView?.addEventListener('message', listener)
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.expiryTimer)
      clearTimeout(this.refreshTimer)
      ++this.sequence
      this.cancelled.next()
      this.cancelled.complete()
      this.document.defaultView?.removeEventListener('message', listener)
    })
  }

  reload() {
    void this.load(this.slug())
  }

  private initialize() {
    this.frame()?.nativeElement.contentWindow?.postMessage(
      {
        channel: 'xpertai.remote_component',
        protocolVersion: 1,
        instanceId: this.instanceId,
        type: 'init',
        locale: this.locale(),
        theme: createRemoteTheme(this.document, this.theme.themeClass() === 'dark' ? 'dark' : 'light')
      },
      '*'
    )
  }

  private async load(slug: string) {
    clearTimeout(this.expiryTimer)
    clearTimeout(this.refreshTimer)
    this.cancelled.next()
    const sequence = ++this.sequence
    this.presentation = null
    this.entry.set(null)
    this.error.set(false)
    this.supportUnavailable.set(false)
    this.signIn.set(false)
    this.ready.set(false)
    this.activeSlug = slug
    this.instanceId = ''
    try {
      this.instanceId = `artifact-${sequence}-${createSecureUuid()}`
      const request = this.library()
        ? this.api.readLibraryPresentation(slug)
        : this.tokenAccess()
          ? this.api.readToken(slug, this.accessToken())
          : this.snapshot()
            ? this.api.readSnapshot(slug)
            : this.api.read(slug)
      const presentation = await firstValueFrom(request.pipe(takeUntil(this.cancelled)))
      if (sequence !== this.sequence) return
      this.presentation = presentation
      this.title.set(presentation.title)
      this.entry.set({
        html: this.sanitizer.bypassSecurityTrustHtml(isolatePresentationHtml(presentation.entry.html)),
        allowDownloads: !this.library() && !this.snapshot() && presentation.allowDownloads === true
      })
      if (this.snapshot() || this.library() || this.tokenAccess()) this.scheduleSnapshotCheck(presentation, sequence)
    } catch (error) {
      if (sequence === this.sequence) {
        if (this.snapshot() && error instanceof HttpErrorResponse && error.status === 401) this.signIn.set(true)
        else {
          const body: unknown = error instanceof HttpErrorResponse ? error.error : null
          this.supportUnavailable.set(
            !!body && typeof body === 'object' && 'code' in body && body.code === 'ARTIFACT_PRESENTATION_UNAVAILABLE'
          )
          this.error.set(true)
        }
      }
    }
  }

  private scheduleSnapshotCheck(presentation: ArtifactPresentation, sequence: number) {
    this.zone.runOutsideAngular(() => this.startSnapshotTimers(presentation, sequence))
  }

  private startSnapshotTimers(presentation: ArtifactPresentation, sequence: number) {
    clearTimeout(this.expiryTimer)
    if (presentation.expiresAt)
      this.expiryTimer = setTimeout(
        () => {
          if (sequence === this.sequence && Date.parse(presentation.expiresAt!) <= Date.now()) {
            this.presentation = null
            this.entry.set(null)
            this.error.set(true)
          }
        },
        Math.min(Math.max(0, Date.parse(presentation.expiresAt) - Date.now()), 2147483647)
      )
    this.refreshTimer = setTimeout(async () => {
      try {
        const current = await firstValueFrom(
          (this.library()
            ? this.api.readLibraryPresentation(this.activeSlug)
            : this.tokenAccess()
              ? this.api.readToken(this.activeSlug, this.accessToken())
              : this.api.readSnapshot(this.activeSlug)
          ).pipe(takeUntil(this.cancelled))
        )
        if (sequence !== this.sequence) return
        if (current.target.versionId !== presentation.target.versionId) {
          this.reload()
          return
        }
        this.scheduleSnapshotCheck(current, sequence)
      } catch {
        if (sequence === this.sequence) {
          this.presentation = null
          this.entry.set(null)
          this.error.set(true)
        }
      }
    }, 60_000)
  }

  private async receive(event: MessageEvent<unknown>) {
    const frame = this.frame()?.nativeElement.contentWindow
    if (!frame || event.source !== frame || !this.presentation) return
    const parsed = presentationMessage.safeParse(event.data)
    if (!parsed.success) return
    const message = parsed.data,
      instanceId = this.instanceId,
      presentation = this.presentation
    const send = (body: object) => {
      if (instanceId === this.instanceId && frame === this.frame()?.nativeElement.contentWindow)
        frame.postMessage(
          {
            channel: 'xpertai.remote_component',
            protocolVersion: 1,
            instanceId,
            ...body
          },
          '*'
        )
    }
    if (message.type === 'ready') {
      if (this.ready()) this.initialize()
      else this.ready.set(true)
      return
    }
    if (message.instanceId !== instanceId) return
    if (message.type === 'requestData') {
      send({ type: 'data', requestId: message.requestId, data: presentation.data })
      return
    }
    if (this.snapshot() || !presentation.operations.includes(message.actionKey) || this.inFlight >= 16) {
      send({ type: 'error', requestId: message.requestId, message: 'ARTIFACT_READ_OPERATION_DENIED' })
      return
    }
    ++this.inFlight
    try {
      const input = { target: presentation.target, operation: message.actionKey, input: message.input }
      const data = await firstValueFrom(
        (this.tokenAccess()
          ? this.api.queryToken(this.activeSlug, this.accessToken(), input)
          : (this.library() ? this.api.queryLibrary.bind(this.api) : this.api.query.bind(this.api))(
              this.activeSlug,
              input
            )
        ).pipe(takeUntil(this.cancelled))
      )
      send({ type: 'actionResult', requestId: message.requestId, result: { success: true, data } })
    } catch {
      if (instanceId !== this.instanceId) return
      try {
        // A query failure does not prove the share was revoked. Reauthorize the
        // displayed version before returning a bounded error to its renderer.
        const current = await firstValueFrom(
          (this.library()
            ? this.api.readLibraryPresentation(this.activeSlug)
            : this.tokenAccess()
              ? this.api.readToken(this.activeSlug, this.accessToken())
              : this.api.read(this.activeSlug)
          ).pipe(takeUntil(this.cancelled))
        )
        if (instanceId !== this.instanceId) return
        if (
          current.target.artifactId !== presentation.target.artifactId ||
          current.target.versionId !== presentation.target.versionId ||
          !current.operations.includes(message.actionKey)
        )
          throw new Error('Artifact presentation changed')
        send({ type: 'error', requestId: message.requestId, message: 'ARTIFACT_READ_OPERATION_FAILED' })
      } catch {
        if (instanceId === this.instanceId) {
          this.error.set(true)
          this.entry.set(null)
        }
      }
    } finally {
      --this.inFlight
    }
  }
}

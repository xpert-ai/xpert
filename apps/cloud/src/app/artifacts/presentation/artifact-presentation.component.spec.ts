import { signal } from '@angular/core'
import { HttpErrorResponse } from '@angular/common/http'
import { ComponentFixture, TestBed } from '@angular/core/testing'
import { provideRouter } from '@angular/router'
import { RouterTestingHarness } from '@angular/router/testing'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { Observable, of, Subject, throwError } from 'rxjs'
import type { ArtifactPresentation } from '@xpert-ai/contracts'
import { XpThemeService } from '@xpert-ai/headless-ui'
import { ArtifactPresentationService } from '@cloud/app/@core/services/artifact-presentation.service'
import { ArtifactPresentationComponent } from './artifact-presentation.component'
import { ArtifactSharePageComponent } from './artifact-share-page.component'

const presentation = (artifactId = 'artifact-1'): ArtifactPresentation => ({
  schemaVersion: 1,
  target: { artifactId, versionId: 'published-1' },
  title: artifactId,
  versionNumber: 1,
  readOnly: true,
  entry: { html: '<html><head></head><body>Viewer</body></html>' },
  data: { title: artifactId },
  operations: ['query']
})
const envelope = { channel: 'xpertai.remote_component', protocolVersion: 1 }

function frameWindow(fixture: ComponentFixture<ArtifactPresentationComponent>) {
  const frame = fixture.nativeElement.querySelector('iframe')
  if (!(frame instanceof HTMLIFrameElement) || !frame.contentWindow) throw new Error('Viewer frame is missing')
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts')
  return frame.contentWindow
}

async function settle(fixture: ComponentFixture<ArtifactPresentationComponent>) {
  fixture.detectChanges()
  await fixture.whenStable()
  fixture.detectChanges()
}

async function settleQuery(fixture: ComponentFixture<ArtifactPresentationComponent>) {
  await settle(fixture)
  await settle(fixture)
}

function receive(source: Window, data: object) {
  window.dispatchEvent(new MessageEvent('message', { source, data: { ...envelope, ...data } }))
}

describe('Artifact presentation page boundary', () => {
  const read = jest.fn((_slug: string) => of(presentation()))
  const readSnapshot = jest.fn((_slug: string) => of(presentation()))
  const readToken = jest.fn((_slug: string, _token: string) => of(presentation()))
  const queryToken = jest.fn(() => of<object>({ rows: [] }))
  const readLibraryPresentation = jest.fn((_id: string) => of(presentation()))
  const queryLibrary = jest.fn(() => of<object>({ rows: [] }))
  const query = jest.fn(() => of<object>({ rows: [] }))
  const themeClass = signal('light')

  beforeEach(() => {
    read.mockReset().mockImplementation(() => of(presentation()))
    readSnapshot.mockReset().mockImplementation(() => of(presentation()))
    readToken.mockReset().mockImplementation(() => of(presentation()))
    queryToken.mockReset().mockImplementation(() => of({ rows: [] }))
    query.mockReset().mockImplementation(() => of({ rows: [] }))
    readLibraryPresentation.mockReset().mockImplementation(() => of(presentation()))
    queryLibrary.mockReset().mockImplementation(() => of({ rows: [] }))
    themeClass.set('light')
    TestBed.configureTestingModule({
      imports: [ArtifactPresentationComponent, TranslateModule.forRoot()],
      providers: [
        {
          provide: ArtifactPresentationService,
          useValue: { read, readSnapshot, readToken, queryToken, query, readLibraryPresentation, queryLibrary }
        },
        { provide: XpThemeService, useValue: { themeClass } },
        provideRouter([{ path: 'artifacts/view/:artifactLinkSlug', component: ArtifactSharePageComponent }])
      ]
    })
  })
  afterEach(() => {
    TestBed.resetTestingModule()
    jest.restoreAllMocks()
  })

  async function open(snapshot = false, library = false, tokenAccess = false) {
    const fixture = TestBed.createComponent(ArtifactPresentationComponent)
    fixture.componentRef.setInput('slug', 'shared-one')
    fixture.componentRef.setInput('snapshot', snapshot)
    fixture.componentRef.setInput('library', library)
    fixture.componentRef.setInput('tokenAccess', tokenAccess)
    fixture.componentRef.setInput('accessToken', tokenAccess ? 'host-only-secret' : '')
    await settle(fixture)
    const source = frameWindow(fixture)
    const post = jest.spyOn(source, 'postMessage')
    receive(source, { type: 'ready' })
    await settle(fixture)
    const init: unknown = post.mock.calls.at(-1)?.[0]
    expect(JSON.stringify(init)).not.toContain('host-only-secret')
    if (!init || typeof init !== 'object' || !('instanceId' in init) || typeof init.instanceId !== 'string') {
      throw new Error('Viewer did not initialize')
    }
    post.mockClear()
    return { fixture, source, post, instanceId: init.instanceId }
  }

  it.each([{}, { allowDownloads: false }])(
    'removes the outer frame download permission on a share with policy %j',
    async (policy) => {
      read.mockReturnValueOnce(of({ ...presentation(), allowDownloads: true }))
      const fixture = TestBed.createComponent(ArtifactPresentationComponent)
      fixture.componentRef.setInput('slug', 'dashboard')
      await settle(fixture)
      const dashboardFrame = fixture.nativeElement.querySelector('iframe')
      expect(dashboardFrame.getAttribute('sandbox')).toBe('allow-scripts allow-downloads')
      expect(fixture.componentInstance.frame()?.nativeElement).toBe(dashboardFrame)

      read.mockReturnValueOnce(of({ ...presentation('report'), ...policy, data: { allowDownloads: true } }))
      fixture.componentRef.setInput('slug', 'report')
      await settle(fixture)
      expect(fixture.nativeElement.querySelector('iframe')).not.toBe(dashboardFrame)
      frameWindow(fixture)
    }
  )

  it.each([true, false, undefined])(
    'applies token presentation download policy %s to the frame',
    async (allowDownloads) => {
      readToken.mockReturnValueOnce(of({ ...presentation(), allowDownloads, data: { allowDownloads: true } }))
      const fixture = TestBed.createComponent(ArtifactPresentationComponent)
      fixture.componentRef.setInput('slug', 'token-dashboard')
      fixture.componentRef.setInput('tokenAccess', true)
      fixture.componentRef.setInput('accessToken', 'host-only-secret')

      await settle(fixture)

      expect(readToken).toHaveBeenCalledWith('token-dashboard', 'host-only-secret')
      expect(fixture.nativeElement.querySelector('iframe').getAttribute('sandbox')).toBe(
        allowDownloads === true ? 'allow-scripts allow-downloads' : 'allow-scripts'
      )
    }
  )

  it('loads and queries an embedded artifact without the secure-context UUID API', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(crypto, 'randomUUID')
    Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: undefined })
    try {
      const { fixture, source, instanceId, post } = await open(false, false, true)
      expect(instanceId).toMatch(/^artifact-\d+-[0-9a-f-]{36}$/)
      receive(source, { type: 'executeAction', requestId: 'query', instanceId, actionKey: 'query', input: {} })
      await settleQuery(fixture)
      expect(queryToken).toHaveBeenCalled()
      expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: 'actionResult', requestId: 'query' }), '*')
    } finally {
      if (descriptor) Object.defineProperty(crypto, 'randomUUID', descriptor)
      else Reflect.deleteProperty(crypto, 'randomUUID')
    }
  })

  it('shows a recoverable error instead of hanging when secure randomness fails', async () => {
    const random = jest.spyOn(crypto, 'getRandomValues').mockImplementation(() => {
      throw new Error('SECURE_RANDOM_UNAVAILABLE')
    })
    const fixture = TestBed.createComponent(ArtifactPresentationComponent)
    fixture.componentRef.setInput('slug', 'shared-one')
    await settle(fixture)
    expect(fixture.componentInstance.error()).toBe(true)
    expect(fixture.nativeElement.querySelector('iframe')).toBeNull()
    expect(read).not.toHaveBeenCalled()
    random.mockRestore()
    fixture.componentInstance.reload()
    await settle(fixture)
    expect(read).toHaveBeenCalledWith('shared-one')
    expect(fixture.componentInstance.error()).toBe(false)
    expect(frameWindow(fixture)).toBeTruthy()
  })

  it('keeps bearer credentials in the host and uses only the token query route', async () => {
    const { fixture, source, instanceId, post } = await open(false, false, true)
    expect(readToken).toHaveBeenCalledWith('shared-one', 'host-only-secret')
    expect(read).not.toHaveBeenCalled()
    expect(readSnapshot).not.toHaveBeenCalled()
    receive(source, {
      type: 'executeAction',
      requestId: 'query',
      instanceId,
      actionKey: 'query',
      input: { controls: {} }
    })
    await settleQuery(fixture)
    expect(queryToken).toHaveBeenCalledWith('shared-one', 'host-only-secret', {
      target: presentation().target,
      operation: 'query',
      input: { controls: {} }
    })
    expect(query).not.toHaveBeenCalled()
    expect(JSON.stringify(post.mock.calls)).not.toContain('host-only-secret')
  })

  it('removes the token viewer when a failed query recheck denies the grant', async () => {
    const { fixture, source, instanceId } = await open(false, false, true)
    queryToken.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 404 })))
    readToken.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 404 })))
    receive(source, { type: 'executeAction', requestId: 'query', instanceId, actionKey: 'query', input: {} })
    await settleQuery(fixture)
    expect(readToken).toHaveBeenCalledTimes(2)
    expect(fixture.nativeElement.querySelector('iframe')).toBeNull()
    expect(fixture.componentInstance.signIn()).toBe(false)
    expect(fixture.componentInstance.error()).toBe(true)
  })

  it('opens a private reference and dispatches queries through its authenticated library endpoints', async () => {
    readLibraryPresentation.mockReturnValueOnce(of({ ...presentation(), allowDownloads: true }))
    const { fixture, source, instanceId } = await open(false, true)
    expect(readLibraryPresentation).toHaveBeenCalledWith('shared-one')
    expect(read).not.toHaveBeenCalled()
    expect(readSnapshot).not.toHaveBeenCalled()
    receive(source, { type: 'executeAction', requestId: 'query', instanceId, actionKey: 'query', input: {} })
    await settle(fixture)
    expect(queryLibrary).toHaveBeenCalled()
    expect(query).not.toHaveBeenCalled()
  })

  it('renders snapshots through the public endpoint and never dispatches query actions', async () => {
    readSnapshot.mockReturnValueOnce(of({ ...presentation(), allowDownloads: true }))
    const { fixture, source, post, instanceId } = await open(true)
    expect(readSnapshot).toHaveBeenCalledWith('shared-one')
    expect(read).not.toHaveBeenCalled()
    receive(source, { type: 'executeAction', requestId: 'query', instanceId, actionKey: 'query', input: {} })
    await settle(fixture)
    expect(query).not.toHaveBeenCalled()
    expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'error' }), '*')
  })

  it('shows login for a restricted snapshot without rendering content', async () => {
    // HTTP failures arrive after subscription; a synchronous rejection inside
    // Angular's effect leaks through Zone's unhandled-rejection test hook.
    readSnapshot.mockReturnValueOnce(
      new Observable<ArtifactPresentation>((subscriber) => {
        const timer = setTimeout(() => subscriber.error(new HttpErrorResponse({ status: 401 })), 0)
        return () => clearTimeout(timer)
      })
    )
    const fixture = TestBed.createComponent(ArtifactPresentationComponent)
    fixture.componentRef.setInput('slug', 'shared-one')
    fixture.componentRef.setInput('snapshot', true)
    await settle(fixture)
    expect(fixture.componentInstance.signIn()).toBe(true)
    expect(fixture.nativeElement.querySelector('iframe')).toBeNull()
    expect(fixture.nativeElement.querySelector('a')?.getAttribute('href')).toContain('/auth/login')
  })

  it('isolates source windows and instances and dispatches only declared operations against the server target', async () => {
    const { fixture, source, post, instanceId } = await open()
    const request = {
      type: 'executeAction',
      requestId: 'query-1',
      instanceId,
      actionKey: 'query',
      input: { controls: {} }
    }
    receive(window, request)
    receive(source, { ...request, instanceId: 'stale' })
    receive(source, { ...request, type: 'invokeClientCommand' })
    await settle(fixture)
    expect(query).not.toHaveBeenCalled()
    expect(post).not.toHaveBeenCalled()
    receive(source, { ...request, actionKey: 'save' })
    await settle(fixture)
    expect(query).not.toHaveBeenCalled()
    expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'error', requestId: 'query-1' }), '*')
    receive(source, request)
    await settle(fixture)
    expect(query).toHaveBeenCalledWith('shared-one', {
      target: presentation().target,
      operation: 'query',
      input: { controls: {} }
    })
    expect(post).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'actionResult', result: { success: true, data: { rows: [] } } }),
      '*'
    )
  })

  it('cancels old requests when the resource changes and never sends stale results to a replacement frame', async () => {
    const { fixture, source, post, instanceId } = await open()
    const pending = new Subject<object>()
    query.mockReturnValueOnce(pending)
    receive(source, { type: 'executeAction', requestId: 'old-query', instanceId, actionKey: 'query', input: {} })
    expect(pending.observed).toBe(true)
    read.mockReturnValueOnce(of(presentation('artifact-2')))
    fixture.componentRef.setInput('slug', 'shared-two')
    await settle(fixture)
    expect(pending.observed).toBe(false)
    pending.next({ private: 'old resource result' })
    expect(post).not.toHaveBeenCalled()
    expect(fixture.componentInstance.title()).toBe('artifact-2')
    expect(fixture.componentInstance.error()).toBe(false)
  })

  it('updates theme and locale without reloading data, and responds to a repeated ready handshake', async () => {
    const { fixture, source, post, instanceId } = await open()
    themeClass.set('dark')
    await settle(fixture)
    expect(post).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'init', instanceId, theme: expect.objectContaining({ mode: 'dark' }) }),
      '*'
    )
    TestBed.inject(TranslateService).use('zh-Hans')
    await settle(fixture)
    expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'init', instanceId, locale: 'zh-Hans' }), '*')
    post.mockClear()
    receive(source, { type: 'ready' })
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: 'init', instanceId }), '*')
    expect(read).toHaveBeenCalledTimes(1)
    expect(query).not.toHaveBeenCalled()
  })

  it('removes the viewer after access is denied and explicitly reauthorizes on reopen', async () => {
    const { fixture, source, instanceId } = await open()
    query.mockReturnValueOnce(throwError(() => new Error('access revoked')))
    read.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 403 })))
    receive(source, { type: 'executeAction', requestId: 'query-1', instanceId, actionKey: 'query', input: {} })
    await settleQuery(fixture)
    expect(fixture.nativeElement.querySelector('iframe')).toBeNull()
    expect(fixture.nativeElement.querySelector('[role="alert"]')).not.toBeNull()
    fixture.componentInstance.reload()
    await settle(fixture)
    expect(read).toHaveBeenCalledTimes(3)
    expect(fixture.componentInstance.error()).toBe(false)
    frameWindow(fixture)
  })

  it.each([400, 403, 500])('keeps an authorized viewer after a data query returns HTTP %s', async (status) => {
    const { fixture, source, post, instanceId } = await open()
    query.mockReturnValueOnce(
      throwError(
        () =>
          new HttpErrorResponse({
            status,
            error: { message: 'Private driver details must not reach the renderer' }
          })
      )
    )
    receive(source, { type: 'executeAction', requestId: 'query-1', instanceId, actionKey: 'query', input: {} })
    await settleQuery(fixture)
    expect(read).toHaveBeenCalledTimes(2)
    expect(frameWindow(fixture)).toBe(source)
    expect(fixture.componentInstance.error()).toBe(false)
    expect(post).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'error',
        requestId: 'query-1',
        message: 'ARTIFACT_READ_OPERATION_FAILED'
      }),
      '*'
    )
    expect(JSON.stringify(post.mock.calls)).not.toContain('Private driver details')
  })

  it('rechecks library access after a source query fails', async () => {
    const { fixture, source, post, instanceId } = await open(false, true)
    queryLibrary.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 400 })))
    receive(source, { type: 'executeAction', requestId: 'query-1', instanceId, actionKey: 'query', input: {} })
    await settleQuery(fixture)
    expect(readLibraryPresentation).toHaveBeenCalledTimes(2)
    expect(read).not.toHaveBeenCalled()
    expect(frameWindow(fixture)).toBe(source)
    expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'error' }), '*')
  })

  it('closes the old viewer if the published version changes during query failure', async () => {
    const { fixture, source, instanceId } = await open()
    query.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 400 })))
    read.mockReturnValueOnce(of({ ...presentation(), target: { artifactId: 'artifact-1', versionId: 'published-2' } }))
    receive(source, { type: 'executeAction', requestId: 'query-1', instanceId, actionKey: 'query', input: {} })
    await settleQuery(fixture)
    expect(fixture.nativeElement.querySelector('iframe')).toBeNull()
    expect(fixture.componentInstance.error()).toBe(true)
  })

  it('cancels an old authorization check without closing a replacement viewer', async () => {
    const { fixture, source, post, instanceId } = await open()
    const pending = new Subject<ArtifactPresentation>()
    query.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 400 })))
    read.mockReturnValueOnce(pending)
    receive(source, { type: 'executeAction', requestId: 'query-1', instanceId, actionKey: 'query', input: {} })
    await settle(fixture)
    expect(pending.observed).toBe(true)
    read.mockReturnValueOnce(of(presentation('artifact-2')))
    fixture.componentRef.setInput('slug', 'shared-two')
    await settle(fixture)
    expect(pending.observed).toBe(false)
    pending.error(new HttpErrorResponse({ status: 403 }))
    expect(post).not.toHaveBeenCalled()
    expect(fixture.componentInstance.title()).toBe('artifact-2')
    expect(fixture.componentInstance.error()).toBe(false)
    frameWindow(fixture)
  })

  it('loads the new resource when Angular reuses the standalone route for a different share slug', async () => {
    const harness = await RouterTestingHarness.create()
    const first = await harness.navigateByUrl('/artifacts/view/shared-one', ArtifactSharePageComponent)
    harness.detectChanges()
    const second = await harness.navigateByUrl('/artifacts/view/shared-two', ArtifactSharePageComponent)
    harness.detectChanges()
    expect(second).toBe(first)
    expect(read.mock.calls.map((call) => call[0])).toEqual(['shared-one', 'shared-two'])
  })
})

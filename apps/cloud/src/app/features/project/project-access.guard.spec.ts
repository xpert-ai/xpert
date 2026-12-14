import { HttpClientTestingModule } from '@angular/common/http/testing'
import { Component, inject } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { provideRouter, Router } from '@angular/router'
import { RouterTestingHarness } from '@angular/router/testing'
import { Store } from '@cloud/app/@core'
import { ProjectAccessContext } from './project-access'
import { matchProjectVisitor } from './project-access.guard'
import { routes, visitorLayout } from './routes'

@Component({ standalone: true, template: '' })
class Probe {
  readonly context = inject(ProjectAccessContext)
}

describe('Project identity selection on the shared detail route', () => {
  const id = '00000000-0000-4000-8000-000000000001'
  const url = '/project/' + id
  const store = { token: '' }
  let harness: RouterTestingHarness
  beforeEach(async () => {
    store.token = ''
    const detail = routes.find((route) => route.path === ':id')!
    expect(visitorLayout[0].component).toBe(detail.component)
    expect(visitorLayout[0].children).toBe(detail.children)
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [
        { provide: Store, useValue: store },
        provideRouter([
          { path: 'project', canMatch: [matchProjectVisitor], children: [{ ...visitorLayout[0], component: Probe }] },
          { path: '**', component: Probe }
        ])
      ]
    })
    harness = await RouterTestingHarness.create()
  })
  afterEach(() => TestBed.resetTestingModule())

  it('uses the visitor boundary if anonymous or forced and reselects the injector on a change of mode', async () => {
    const anonymous = await harness.navigateByUrl(url, Probe)
    expect(anonymous.context.session).not.toBeNull()
    store.token = 'signed in'
    const member = await harness.navigateByUrl(url + '/timeline', Probe)
    expect(member.context.session).toBeNull()
    const visitor = await harness.navigateByUrl(url + '/timeline?access=public', Probe)
    expect(visitor.context.session).not.toBeNull()
    expect(visitor.context.can('view.interact')).toBe(false)
    expect((await harness.navigateByUrl(url + '/files?access=public', Probe)).context).toBe(visitor.context)
    expect((await harness.navigateByUrl(url + '/files', Probe)).context.session).toBeNull()
  })

  it.each([
    ['assets', 'files'],
    ['plan', 'timeline']
  ])('keeps PUBLIC on the %s redirect', async (alias, path) => {
    store.token = 'signed in'
    const page = await harness.navigateByUrl(url + '/' + alias + '?access=public', Probe)
    expect(page.context.session).not.toBeNull()
    expect(TestBed.inject(Router).url).toBe(url + '/' + path + '?access=public')
  })

  it.each(['config', 'tasks', 'library'])(
    'retains the visitor scope for %s and waits for an explicit grant',
    async (path) => {
      store.token = 'signed in'
      const target = url + '/' + path + '?access=public'
      const page = await harness.navigateByUrl(target, Probe)
      expect(TestBed.inject(Router).url).toBe(target)
      expect(page.context.canOpen(path)).toBe(false)
      page.context.session!.allowedActions.set(['conversation.read'])
      page.context.session!.views.set([
        { slot: 'project.configuration', viewKey: 'config', readActions: [] },
        { slot: 'project.content', viewKey: 'library', readActions: [] }
      ])
      expect(page.context.canOpen(path)).toBe(true)
      expect(page.context.can('assistant.use')).toBe(false)
      expect(page.context.can('project.content.read')).toBe(false)
    }
  )

  it('keeps grants separate for providers sharing a slot and drops revoked Views', async () => {
    const { context } = await harness.navigateByUrl(url + '/library?access=public', Probe)
    const slot = 'project.content'
    const key = 'reports.views__reports.summary'
    const manifest = {
      key,
      slot,
      hostType: 'project',
      title: 'Reports',
      view: { type: 'raw_json' as const },
      actions: ['summary', 'private'].map((key) => ({ key, label: key, actionType: 'invoke' as const }))
    }
    const views = [manifest, { ...manifest, key: 'other' }, { ...manifest, slot: 'project.files' }]
    context.session!.views.set([{ slot, viewKey: key, readActions: ['summary'] }])
    expect(context.canOpen('library')).toBe(true)
    expect(context.contentViews(views)).toEqual([{ ...manifest, actions: [manifest.actions[0]] }])
    context.session!.views.set([])
    expect(context.canOpen('library')).toBe(false)
    expect(context.contentViews(views)).toEqual([])
  })

  it.each(['application', 'pipelines'])('keeps restricted deep link %s out of the member layout', async (path) => {
    store.token = 'signed in'
    const page = await harness.navigateByUrl(url + '/' + path + '?access=public&chat=open', Probe)
    expect(page.context.session).not.toBeNull()
    expect(page.context.canOpen(path)).toBe(false)
    expect(TestBed.inject(Router).url).toBe(url + '?access=public')
  })

  it.each(['/project', '/project/execution-analysis', '/project/invitations/accept', '/project/not-an-id'])(
    'leaves %s under the existing signed-in guards',
    async (path) => {
      const page = await harness.navigateByUrl(path + '?access=public', Probe)
      expect(page.context.session).toBeNull()
    }
  )
})

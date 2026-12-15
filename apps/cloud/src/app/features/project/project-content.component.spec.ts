import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { HttpClient } from '@angular/common/http'
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router'
import { of } from 'rxjs'
import type { XpertExtensionViewManifest } from '@xpert-ai/contracts'
import { Store, ViewExtensionApiService } from '../../@core'
import { PublicProjectSessionService } from '../../@core/services/public-project-session.service'
import { ViewClientCommandRegistry } from '../../@shared/view-extension/view-client-command-registry.service'
import { XpertProjectFacade } from './project.facade'
import { XpertProjectContentComponent } from './project-content.component'
import { contentQuery } from './project-content-navigation'

const resourceId = 'f0f07e56-501c-4369-81f2-9377d8e5bb86'
const library: XpertExtensionViewManifest = {
  key: 'library',
  title: 'Library',
  hostType: 'project',
  slot: 'project.content',
  view: {
    type: 'remote_component',
    runtime: 'react',
    protocolVersion: 1,
    component: { entry: 'library', isolation: 'iframe' }
  }
}
const editor: XpertExtensionViewManifest = { ...library, key: 'editor', workbench: { openMode: 'on-demand' } }

async function fixture(query: { view?: string; viewSelection?: string } = {}, interactive = true, ready = true) {
  const paramMap = convertToParamMap({ id: 'project' }),
    queryParamMap = convertToParamMap(query)
  const api = { getSlotViews: jest.fn(() => of([library, editor])) }
  const http = {
    post: jest.fn(() => of({ viewKey: 'editor', selectionId: resourceId, parameters: { contentProvider: 'spaces' } }))
  }
  const router = { navigate: jest.fn(async () => true) }
  const project = signal({ id: 'project' })
  const grant = { slot: library.slot, viewKey: library.key, readActions: [] }
  const views = signal(ready ? [grant] : [])
  TestBed.configureTestingModule({
    imports: [XpertProjectContentComponent],
    providers: [
      ...(!interactive ? [{ provide: PublicProjectSessionService, useValue: { views } }] : []),
      { provide: Store, useValue: { user$: of({ id: 'user' }), organizationId: 'organization' } },
      {
        provide: XpertProjectFacade,
        useValue: { project, projectAccess: () => ({ capabilities: { canRead: true } }) }
      },
      { provide: HttpClient, useValue: http },
      { provide: ViewExtensionApiService, useValue: api },
      { provide: Router, useValue: router },
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: { queryParamMap },
          queryParamMap: of(queryParamMap),
          parent: { snapshot: { paramMap }, paramMap: of(paramMap) }
        }
      }
    ]
  })
  TestBed.overrideComponent(XpertProjectContentComponent, { set: { template: '', imports: [] } })
  const fixture = TestBed.createComponent(XpertProjectContentComponent)
  fixture.detectChanges()
  await Promise.resolve()
  const registry = fixture.debugElement.injector.get(ViewClientCommandRegistry)
  const context = {
    hostType: 'project',
    hostId: 'project',
    viewKey: query.view ?? 'library',
    manifest: query.view ? editor : library
  }
  return { fixture, component: fixture.componentInstance, registry, context, api, http, router, project, views, grant }
}

it('waits for the matching project and its content grant on direct entry and unmounts on revocation', async () => {
  const f = await fixture({}, false, false)
  expect(f.api.getSlotViews).not.toHaveBeenCalled()
  expect(f.component.error()).toBeNull()

  f.project.set({ id: 'other' })
  f.views.set([f.grant])
  f.fixture.detectChanges()
  expect(f.api.getSlotViews).not.toHaveBeenCalled()

  f.project.set({ id: 'project' })
  f.fixture.detectChanges()
  await Promise.resolve()
  expect(f.api.getSlotViews).toHaveBeenCalledTimes(1)
  expect(f.component.manifest()?.key).toBe(library.key)

  f.views.set([])
  f.fixture.detectChanges()
  expect(f.component.visibleFrames()).toEqual([])
  expect(f.component.manifest()).toBeNull()
  expect(f.api.getSlotViews).toHaveBeenCalledTimes(1)
})

it('discovers a human Project library without an Assistant and resolves resources in that same Project', async () => {
  const f = await fixture()
  expect(f.component.manifest()?.key).toBe('library')
  expect(f.component.entries().map((view) => view.key)).toEqual(['library'])
  expect(f.component.userId()).toBe('user')
  const result = await f.registry.execute('workbench.content.resolve', { resourceId, providerKey: 'spaces' }, f.context)
  expect(result).toMatchObject({ success: true, navigation: { viewKey: 'editor', selectionId: resourceId } })
  expect(f.http.post).toHaveBeenCalledWith(expect.stringContaining('/project/content-files/resolve'), {
    resourceId,
    providerKey: 'spaces'
  })
  expect(
    await f.registry.execute('workbench.content.resolve', { resourceId }, { ...f.context, hostId: 'another-project' })
  ).toMatchObject({ success: false, code: 'stale_context' })
})

it('shows the entry switcher only when there is another library to open', async () => {
  const f = await fixture()
  expect(f.component.showEntryNavigation()).toBe(false)
  f.api.getSlotViews.mockReturnValue(of([library, editor, { ...library, key: 'other' }]))
  await f.component.reload()
  expect(f.component.showEntryNavigation()).toBe(true)
})

it('blocks close and navigation until a dirty editor confirms persistence', async () => {
  const f = await fixture({ view: 'editor', viewSelection: resourceId })
  expect(f.component.showEntryNavigation()).toBe(true)
  expect(await f.registry.execute('workbench.content.status', { resourceId, dirty: true }, f.context)).toEqual({
    success: true
  })
  expect(await f.component.prepareLeave()).toBe(false)
  expect(
    await f.registry.execute('workbench.navigation.open', { target: 'workbench.view', viewKey: 'library' }, f.context)
  ).toEqual({ success: false, code: 'unsaved_changes' })
  expect(f.router.navigate).not.toHaveBeenCalled()
  await f.registry.execute('workbench.content.status', { resourceId, dirty: false }, f.context)
  expect(await f.component.prepareLeave()).toBe(true)
  await f.registry.execute('workbench.navigation.open', { target: 'workbench.view', viewKey: 'library' }, f.context)
  expect(f.router.navigate).toHaveBeenCalledWith(
    [],
    expect.objectContaining({
      queryParams: {
        view: 'library',
        viewSelection: null,
        contentResource: null,
        viewParameters: null
      }
    })
  )
})

it('restores scalar navigation state and rejects malformed deep links', () => {
  expect(contentQuery(resourceId, '{"blockId":"anchor","filter":["a","b"]}')).toEqual({
    selectionId: resourceId,
    parameters: { blockId: 'anchor', filter: ['a', 'b'] }
  })
  expect(() => contentQuery(resourceId, '{"scope":{"projectId":"other"}}')).toThrow()
  expect(() => contentQuery(resourceId, 'broken')).toThrow()
})

it('resolves authorized document links with the current project and organization, without a conversation', async () => {
  const f = await fixture()
  const result = await f.registry.execute(
    'workbench.content.link',
    { resourceId, providerKey: 'spaces', blockId: 'anchor' },
    f.context
  )
  expect(result).toMatchObject({ success: true, url: expect.any(String) })
  const url = new URL((result as { url: string }).url)
  expect(url.pathname).toBe('/project/project/library')
  expect(Object.fromEntries(url.searchParams)).toEqual({
    organizationId: 'organization',
    view: 'editor',
    viewSelection: resourceId,
    contentResource: resourceId,
    viewParameters: JSON.stringify({ contentProvider: 'spaces', blockId: 'anchor' })
  })
  expect(f.router.navigate).not.toHaveBeenCalled()
})

it('keeps the library but disables member scope and editor commands without interaction rights', async () => {
  const f = await fixture({}, false)
  expect(f.component.manifest()?.key).toBe('library')
  expect(f.component.readOnly()).toBe(true)
  expect(f.component.views()).toEqual([library])
  expect(f.component.showEntryNavigation()).toBe(false)
  expect(f.component.visibleFrames().map((frame) => frame.manifest.key)).toEqual(['library'])
  expect(f.component.scope()).toBeNull()
  expect(await f.registry.execute('workbench.content.resolve', { resourceId }, f.context)).toMatchObject({
    success: false
  })
  expect(f.http.post).not.toHaveBeenCalled()
})

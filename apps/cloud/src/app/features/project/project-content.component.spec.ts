import { TestBed } from '@angular/core/testing'
import { HttpClient } from '@angular/common/http'
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router'
import { of } from 'rxjs'
import type { XpertExtensionViewManifest } from '@xpert-ai/contracts'
import { Store, ViewExtensionApiService } from '../../@core'
import { ViewClientCommandRegistry } from '../../@shared/view-extension/view-client-command-registry.service'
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

async function fixture(query: { view?: string; viewSelection?: string } = {}) {
  const paramMap = convertToParamMap({ id: 'project' }),
    queryParamMap = convertToParamMap(query)
  const api = { getSlotViews: jest.fn(() => of([library, editor])) }
  const http = {
    post: jest.fn(() => of({ viewKey: 'editor', selectionId: resourceId, parameters: { contentProvider: 'spaces' } }))
  }
  const router = { navigate: jest.fn(async () => true) }
  TestBed.configureTestingModule({
    imports: [XpertProjectContentComponent],
    providers: [
      { provide: Store, useValue: { user$: of({ id: 'user' }), organizationId: 'organization' } },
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
  await Promise.resolve()
  const registry = fixture.debugElement.injector.get(ViewClientCommandRegistry)
  const context = {
    hostType: 'project',
    hostId: 'project',
    viewKey: query.view ?? 'library',
    manifest: query.view ? editor : library
  }
  return { fixture, component: fixture.componentInstance, registry, context, api, http, router }
}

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

it('blocks close and navigation until a dirty editor confirms persistence', async () => {
  const f = await fixture({ view: 'editor', viewSelection: resourceId })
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

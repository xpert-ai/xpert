import { TestBed } from '@angular/core/testing'
import { Router, provideRouter } from '@angular/router'
import { redirectConnectorCatalog } from './connector-redirect'

describe('Legacy connector bookmarks', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideRouter([])] }))
  function redirect(params: Record<string, string>, queryParams: Record<string, string>) {
    const tree = TestBed.runInInjectionContext(() => redirectConnectorCatalog({ params, queryParams, fragment: null }))
    return TestBed.inject(Router).serializeUrl(tree)
  }
  it('moves an old search into Explore using the workspace from the path', () => {
    expect(redirect({ id: 'one' }, { search: 'git hub', workspaceId: 'two' })).toBe(
      '/explore?tab=connectors&workspaceId=one&search=git%20hub'
    )
    expect(redirect({}, { section: 'connectors' })).toBe('/explore?tab=connectors')
  })
  it('preserves the desktop target for the existing management grant and identity checks', () => {
    expect(redirect({ id: 'one' }, { provider: 'github', workspaceId: 'two', organizationId: 'org' })).toBe(
      '/xpert/w/one/connectors?provider=github&workspaceId=two&organizationId=org'
    )
  })
})

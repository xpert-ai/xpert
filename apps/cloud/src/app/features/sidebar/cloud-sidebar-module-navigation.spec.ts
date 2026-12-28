import { DefaultUrlSerializer } from '@angular/router'
import { explorePanelLinks, modulePanelLinks } from './cloud-sidebar-module-navigation'

const limited = { resourceAdmin: false, monitoring: false, usage: false }
describe('module panel navigation', () => {
  it('keeps privileged plugin resources separate from general plugin access', () => {
    expect(modulePanelLinks('plugins', limited).map((item) => item.id)).toEqual(['plugins', 'marketplace'])
    expect(modulePanelLinks('plugins', { ...limited, resourceAdmin: true }).map((item) => item.id)).toEqual([
      'plugins',
      'marketplace',
      'agent-plugins'
    ])
  })
  it('takes members directly to the application directory', () => {
    expect(modulePanelLinks('applications', limited)).toMatchObject([
      { path: '/explore', queryParams: { catalog: 'applications' } }
    ])
  })
  it('requires both monitoring availability and usage permission for usage navigation', () => {
    expect(modulePanelLinks('models', limited).map((item) => item.id)).toEqual(['basic'])
    expect(modulePanelLinks('models', { ...limited, usage: true }).map((item) => item.id)).toEqual(['basic'])
    expect(modulePanelLinks('models', { ...limited, monitoring: true }).map((item) => item.id)).toEqual([
      'basic',
      'overview'
    ])
    expect(modulePanelLinks('models', { ...limited, monitoring: true, usage: true }).map((item) => item.id)).toEqual([
      'basic',
      'overview',
      'usage'
    ])
  })
  it('retains all existing evolution sections and distinct durable MCP destinations', () => {
    expect(modulePanelLinks('evolution', limited).map((item) => item.id)).toEqual([
      'overview',
      'targets',
      'learning',
      'evaluation',
      'release'
    ])
    expect(modulePanelLinks('mcp', limited).map((item) => item.queryParams?.section)).toEqual(['services', 'runtimes'])
  })
  it('does not turn assistant approval into a different authorization domain', () => {
    expect(modulePanelLinks('approvals', limited).map((item) => item.path)).toEqual(['/xpert-access-requests'])
    expect(modulePanelLinks(undefined, limited)).toEqual([])
  })
})

describe('Explore sidebar destinations', () => {
  const links = (url: string, enabled = true) => explorePanelLinks(new DefaultUrlSerializer().parse(url), enabled)
  const active = (url: string) =>
    links(url)
      .filter((link) => link.active)
      .map((link) => link.id)

  it('retains directory searches, keeping the target workspace only on the connector link', () => {
    const items = links('/explore?tab=connectors&search=docs&workspaceId=work')
    expect(items.map((item) => item.id)).toEqual([
      'experts',
      'applications',
      'connectors',
      'skills',
      'templates',
      'all'
    ])
    expect(items.every((item) => item.path === '/explore')).toBe(true)
    expect(items.map((item) => item.queryParams)).toEqual([
      { tab: 'agent-square', search: 'docs' },
      { catalog: 'applications', search: 'docs' },
      { tab: 'connectors', search: 'docs', workspaceId: 'work' },
      { tab: 'skills', search: 'docs' },
      { catalog: 'templates', search: 'docs' },
      { tab: 'all', search: 'docs' }
    ])
  })

  it('keeps only skills and connectors when the marketplace is disabled', () => {
    const items = links('/explore?catalog=apps', false)
    expect(items.map(({ id, active }) => [id, active])).toEqual([
      ['skills', true],
      ['connectors', false]
    ])
  })

  it.each([
    ['/explore?search=test', 'experts'],
    ['/explore?tab=agents', 'experts'],
    ['/explore?catalog=apps', 'applications'],
    ['/explore/apps/id', 'applications'],
    ['/explore?catalog=template', 'templates'],
    ['/explore/templates/id', 'templates'],
    ['/explore?tab=all', 'all'],
    ['/xpert/w?section=skills', 'skills'],
    ['/xpert/w/abc/bosi-connectors', 'connectors']
  ])('highlights exactly one owner for %s', (url, id) => {
    expect(active(url)).toEqual([id])
  })

  it('does not pick up search or selection from another module', () => {
    const url = '/xpert/w/abc/skills?search=private&workspaceId=abc'
    expect(active(url)).toEqual([])
    expect(links(url).every((item) => !item.queryParams?.search && !item.queryParams?.workspaceId)).toBe(true)
  })
})

import { exploreLinks, exploreSection, type ExploreLink } from './explore-navigation'
import { interleave } from './directory/resources'
import { normalizeExploreTab } from './explore-route-state'

describe('Explore route state', () => {
  it('defaults to the agent square when the marketplace is enabled', () => {
    expect(normalizeExploreTab(null, true)).toBe('agent-square')
    expect(normalizeExploreTab(undefined, true)).toBe('agent-square')
    expect(normalizeExploreTab('unknown', true)).toBe('agent-square')
  })

  it('keeps explicit tab deep links', () => {
    expect(normalizeExploreTab('agent-square', true)).toBe('agent-square')
    expect(normalizeExploreTab('agents', true)).toBe('agent-square')
    expect(normalizeExploreTab('skills', true)).toBe('skills')
    expect(normalizeExploreTab('connectors', true)).toBe('connectors')
  })

  it('falls back to skills when the marketplace is disabled', () => {
    expect(normalizeExploreTab(null, false)).toBe('skills')
    expect(normalizeExploreTab('agent-square', false)).toBe('skills')
  })
})

describe('Explore directory', () => {
  it('shows a mixed list at the root and keeps explicit catalogs and old deep links', () => {
    expect(exploreSection(null, null, true)).toBe('all')
    expect(exploreSection('agents', null, true)).toBe('experts')
    expect(exploreSection('agent-square', 'apps', true)).toBe('applications')
    expect(exploreSection(null, 'template', true)).toBe('templates')
    for (const link of Object.values(exploreLinks)) {
      const { tab, catalog }: ExploreLink['params'] = link.params
      expect(exploreSection(tab ?? null, catalog ?? null, true)).toBe(link.id)
    }
  })

  it('prevents disabled marketplace links from activating the directory', () => {
    expect(exploreSection(null, null, false)).toBe('skills')
    expect(exploreSection(null, 'applications', false)).toBe('skills')
    expect(exploreSection('connectors', null, false)).toBe('connectors')
    expect(exploreSection('skills', 'templates', true)).toBe('skills')
  })

  it('interleaves ranked sources and keeps results when some lists are empty', () => {
    expect(interleave([[1, 6], [2], [3, 7, 8], [4], [5]])).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(interleave([[], [1, 2], [], [3]])).toEqual([1, 3, 2])
    expect(interleave([])).toEqual([])
  })
})

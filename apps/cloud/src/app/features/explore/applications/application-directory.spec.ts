import type { ApplicationCard } from '@cloud/app/@core/services/plugin-application.service'
import type { PluginMarketplaceResponse } from '@xpert-ai/contracts'
import {
  applicationAction,
  applicationBadge,
  canReconfigure,
  directoryCategories
} from '../../../../../../../libs/utils/application-directory'
import { directoryApplications, partitionApplications } from './application-directory'

jest.mock('@cloud/app/@core', () => ({ resolveI18nText: jest.requireActual('@xpert-ai/contracts').resolveI18nText }))

const pluginName = '@xpert-ai/plugin-live-dashboard'
const appName = 'live-dashboard'
const id = pluginName + ':' + appName
const card: ApplicationCard = {
  hasCardImages: true,
  application: {
    id,
    pluginName,
    appName,
    displayName: 'Dashboard',
    scope: 'organization',
    config: { scope: 'organization' }
  },
  status: { appId: id, status: 'ready', initializationAccess: 'allowed' },
  marketplace: { category: 'data-analytics', tags: ['Metrics'] }
}
const market: PluginMarketplaceResponse = {
  sources: [],
  total: 2,
  updatedAt: null,
  items: [
    {
      name: 'dashboard',
      packageName: pluginName,
      section: 'official',
      contributions: [
        { name: appName, type: 'app', displayName: 'Dashboard' },
        { name: 'table', type: 'app', displayName: 'Table' },
        { name: 'skip', type: 'skill' }
      ]
    },
    {
      name: 'other',
      section: 'community',
      contributions: [
        {
          name: appName,
          type: 'app',
          displayName: '{"en":"Activity","zh-Hans":"动态"}',
          icon: { type: 'svg', value: '<svg></svg>' }
        }
      ]
    }
  ]
}

describe('Explore application directory', () => {
  it('merges by both package and app, prefers loaded status and shows each featured app once', () => {
    const rows = directoryApplications([card], market, 'zh-Hans')
    const { featured, groups } = partitionApplications(rows, '', null, null)
    expect(featured).toHaveLength(1)
    expect(featured[0]).toMatchObject({ card, state: 'ready', group: 'official' })
    expect(groups.map((g) => [g.key, g.rows.map((r) => r.title)])).toEqual([
      ['official', ['Table']],
      ['community', ['动态']]
    ])
    expect(groups[1].rows[0].item.icon).toEqual({
      type: 'image',
      value: expect.stringMatching(/^data:image\/svg\+xml.*%3Csvg%3E/)
    })
  })
  it('keeps apps with missing or unavailable covers in the list without duplicating them', () => {
    const absent = directoryApplications([{ ...card, hasCardImages: false }], market, 'en')
    const loaded = directoryApplications([card], market, 'en')
    for (const results of [
      partitionApplications(absent, '', null, null),
      partitionApplications(loaded, '', null, null, new Set([id])),
      partitionApplications(directoryApplications([], market, 'en'), '', null, null)
    ]) {
      expect(results.featured).toEqual([])
      expect(results.groups.flatMap((g) => g.rows).filter((r) => r.item.id === id)).toHaveLength(1)
    }
  })

  it('searches the full directory and applies category and runtime status together', () => {
    const rows = directoryApplications([card], market, 'en')
    const results = partitionApplications(rows, ' METRICS ', 'data-analytics', 'ready')
    expect(results.featured).toEqual([])
    expect(results.groups[0].rows.map((r) => r.item.id)).toEqual([id])
    expect(partitionApplications(rows, '', 'data-analytics', 'installable').groups).toEqual([])
    expect(
      partitionApplications(rows, '', null, 'installable').groups.flatMap((g) => g.rows.map((r) => r.title))
    ).toEqual(['Table', 'Activity'])
  })
  it('does not offer a restricted loaded app for installation even with stale marketplace data', () => {
    const rows = directoryApplications(
      [{ ...card, status: { appId: id, status: 'not_installed', initializationAccess: 'role_required' } }],
      market,
      'en'
    )
    expect(rows.some((row) => row.item.id === id)).toBe(false)
  })
  it('keeps installed apps needing setup distinct from missing plugins without guessing their origin', () => {
    const rows = directoryApplications(
      [{ ...card, status: { ...card.status, status: 'not_installed' } }],
      undefined,
      'en'
    )
    expect(rows[0]).toMatchObject({ group: 'installed', state: 'not_installed', item: { availability: 'available' } })
    expect(partitionApplications(rows, '', null, 'installable').groups).toEqual([])
  })
  it('skips inactive installed packages and deprecated releases', () => {
    expect(
      directoryApplications(
        [],
        {
          ...market,
          items: [
            { ...market.items[0], installed: true },
            { ...market.items[1], deprecated: true }
          ]
        },
        'en'
      )
    ).toEqual([])
  })
})

describe('Shared application actions and filters', () => {
  it('offers only the operation permitted by the selected installation', () => {
    const status: ApplicationCard['status'] = { appId: id, status: 'ready', initializationAccess: 'role_required' }
    expect(applicationAction()).toBe('install')
    expect(applicationAction(status)).toBe('open')
    expect(canReconfigure(status)).toBe(false)
    expect(canReconfigure({ ...status, initializationAccess: 'allowed' })).toBe(true)
    expect(applicationAction({ ...status, status: 'failed' })).toBe('details')
    expect(
      applicationAction({ ...status, status: 'not_installed', initializationAccess: 'organization_required' })
    ).toBe('switchOrganization')
    for (const [state, action] of [
      ['not_installed', 'initialize'],
      ['configuring', 'resume'],
      ['failed', 'repair'],
      ['degraded', 'repair'],
      ['initializing', 'initializing']
    ] as const) {
      const current = { ...status, status: state, initializationAccess: 'allowed' as const }
      expect(applicationAction(current)).toBe(action)
      expect(canReconfigure(current)).toBe(false)
      expect(applicationBadge('activating', current)).toBe('activating')
    }
  })
  it('finds featured apps by localized description, tagline, plugin, developer, category and tags', () => {
    const rows = directoryApplications(
      [
        {
          ...card,
          application: {
            ...card.application,
            description: { en_US: 'Actual spend' },
            config: { scope: 'organization', presentation: { developer: 'Reports team', tagline: 'Overview' } }
          },
          marketplace: { ...card.marketplace, featured: true }
        }
      ],
      undefined,
      'en'
    )
    for (const term of [' SPEND ', 'overview', pluginName, 'reports team', 'data-analytics', 'METRICS']) {
      const found = partitionApplications(rows, term, 'featured', 'ready')
      expect(found.groups.flatMap((g) => g.rows.map((r) => r.item.id))).toEqual([id])
    }
    expect(directoryCategories).toEqual(jest.requireActual('@xpert-ai/contracts').PLUGIN_MARKETPLACE_CATEGORIES)
  })
})

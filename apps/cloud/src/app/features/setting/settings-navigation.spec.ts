import type { SettingsMenuItem } from '../menus'
import { TestBed } from '@angular/core/testing'
import { ZardIconComponent } from '@xpert-ai/headless-ui'
import { buildSettingsNavigation, findSettingsNavigationItem } from './settings-navigation'

const account: SettingsMenuItem = { path: 'account', label: 'Account', icon: 'user' }
const access = { membership: true, models: true, gateway: true }

describe('settings navigation', () => {
  it('renders every generated personal entry with the standard rounded SVG provider', () => {
    const groups = buildSettingsNavigation([account], { ...access, personalApiKeys: true })
    const fixture = TestBed.createComponent(ZardIconComponent)
    for (const item of groups[0].items) {
      fixture.componentRef.setInput('zType', item.icon)
      fixture.detectChanges()
      const host: HTMLElement = fixture.nativeElement
      const svg = host.querySelector('hugeicons-icon svg')
      expect({ path: item.path, stroke: svg?.getAttribute('stroke-width') }).toEqual({
        path: item.path,
        stroke: '1.5'
      })
      expect(host.querySelector('i, lucide-angular')).toBeNull()
    }
  })

  it('retains only the supplied management entries, including extension menus', () => {
    const allowed: SettingsMenuItem[] = [
      account,
      { path: 'users', label: 'Users', icon: 'users' },
      { path: 'features/organization', label: 'Features', icon: 'settings' },
      { path: 'extension-settings', label: 'Extension', icon: 'plug', data: { translationKey: 'Custom.Settings' } }
    ]
    const groups = buildSettingsNavigation(allowed, access)
    const management = groups.flatMap((group) => group.items).filter((item) => !item.path.startsWith('account/'))
    expect(management.map((item) => item.path).sort()).toEqual(
      allowed
        .slice(1)
        .map((item) => item.path)
        .sort()
    )
    expect(groups.find((group) => group.key === 'Extensions')?.items[0].translationKey).toBe('Custom.Settings')
  })

  it('keeps account capabilities independent when flattening the old tabs', () => {
    const paths = (flags: typeof access) =>
      buildSettingsNavigation([account], flags).flatMap((group) => group.items.map((item) => item.path))
    expect(paths({ membership: false, models: true, gateway: false })).toEqual([
      'account/models',
      'account/profile',
      'account/password'
    ])
    expect(paths({ membership: true, models: false, gateway: false })).toEqual([
      'account/usage',
      'account/billing',
      'account/profile',
      'account/password'
    ])
    expect(paths(access)).toContain('account/api')
  })

  it('does not reintroduce missing or empty groups', () => {
    expect(buildSettingsNavigation([], access)).toEqual([])
    expect(buildSettingsNavigation([account], access).map((group) => group.key)).toEqual(['Personal'])
  })

  it('shows personal API keys below the profile independently of membership and model access', () => {
    const groups = buildSettingsNavigation([account], {
      membership: false,
      models: false,
      gateway: false,
      personalApiKeys: true
    })
    expect(groups[0].items.map((item) => item.path)).toEqual([
      'account/profile',
      'account/api-keys',
      'account/password'
    ])
    expect(findSettingsNavigationItem(groups, 'account/api-keys')?.translationKey).toBe('XP.PersonalApiKeys.Title')
    expect(
      buildSettingsNavigation([account], { ...access, personalApiKeys: false })[0].items.some(
        (item) => item.path === 'account/api-keys'
      )
    ).toBe(false)
  })

  it('retains active parent navigation on detail URLs without matching unrelated prefixes', () => {
    const groups = buildSettingsNavigation([{ path: 'users', label: 'Users', icon: 'users' }], access)
    expect(findSettingsNavigationItem(groups, 'users/user-id/security')?.path).toBe('users')
    expect(findSettingsNavigationItem(groups, 'users-other')).toBeUndefined()
  })
})

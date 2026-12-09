/** Only an App setup destination survives first-account bootstrap; external redirects are never retained. */
export function applicationSetupTarget(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null
  try {
    const url = new URL(value, 'https://xpert.invalid')
    if (url.origin !== 'https://xpert.invalid') return null
    if (url.pathname.startsWith('/onboarding') || url.pathname === '/auth/login') {
      const target = url.searchParams.get('returnUrl')
      // A single internal App destination is sufficient; never follow redirect chains.
      return target?.startsWith('/explore/apps/') ? applicationSetupTarget(target) : null
    }
    if (!/^\/explore\/apps\/[a-zA-Z0-9_.-]+$/.test(url.pathname) || url.searchParams.get('setup') !== '1') return null
    const plugin = url.searchParams.get('plugin')
    if (!plugin || !/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/.test(plugin)) return null
    return `${url.pathname}?${new URLSearchParams({ plugin, setup: '1' })}`
  } catch {
    return null
  }
}

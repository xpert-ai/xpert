import { applicationSetupTarget } from './application-setup-target'

describe('App setup destination', () => {
  const target = '/explore/apps/example?plugin=%40example%2Fapp&setup=1'
  it('preserves a generic App target through account creation and login', () => {
    expect(applicationSetupTarget(target)).toBe(target)
    expect(applicationSetupTarget(`/onboarding/tenant?returnUrl=${encodeURIComponent(target)}`)).toBe(target)
    expect(applicationSetupTarget(`/auth/login?returnUrl=${encodeURIComponent(target)}`)).toBe(target)
    expect(applicationSetupTarget(`${target}&token=secret#fragment`)).toBe(target)
  })
  it('rejects external, recursive and unrelated destinations', () => {
    for (const input of [
      null,
      'https://evil.test',
      '//evil.test',
      '/\\evil.test',
      '/home',
      '/explore/apps/a?setup=1',
      '/explore/apps/a?plugin=app',
      '/explore/apps/%2e%2e?plugin=app&setup=1',
      '/onboarding?returnUrl=%2Fonboarding',
      '/explore/apps/a?plugin=https%3A%2F%2Fevil.test&setup=1'
    ]) {
      expect(applicationSetupTarget(input)).toBeNull()
    }
  })
})

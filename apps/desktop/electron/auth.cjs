const { apiRootUrl } = require('./connection/urls.mjs')

function providerUrl(value, config) {
  try {
    const url = new URL(value, `${apiRootUrl(config.apiUrl)}/`)
    const origins = [new URL(config.apiUrl).origin, new URL(config.webUrl).origin]
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !origins.includes(url.origin))
      return null
    return url.href
  } catch {
    return null
  }
}

function createAuthMethods(ClientError) {
  const email = (value) => {
    if (typeof value !== 'string' || value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()))
      throw new ClientError('Enter a valid email address.')
    return value.trim().toLowerCase()
  }
  const password = (input, minimum) => {
    if (typeof input?.password !== 'string' || input.password.length < minimum)
      throw new ClientError('Use at least {{count}} characters for your password.', 400, { count: minimum })
    if (input.password !== input.confirmPassword) throw new ClientError('The passwords do not match.')
    return { password: input.password, confirmPassword: input.confirmPassword }
  }
  return {
    async authOptions() {
      const generation = this.generation
      const [settings, discovery] = await Promise.all([
        this.request('/api/auth/options', { auth: false }),
        this.request('/api/auth/sso/providers', { auth: false })
      ])
      if (generation !== this.generation) throw new ClientError('The session changed. Please retry.', 409)
      if (typeof settings?.publicSignup !== 'boolean' || !Array.isArray(discovery?.providers))
        throw new ClientError('Invalid authentication options.')
      const providers = discovery.providers.flatMap((item) => {
        const startUrl = typeof item?.startUrl === 'string' && providerUrl(item.startUrl, this.config)
        return typeof item?.provider === 'string' && item.provider && typeof item.displayName === 'string' && startUrl
          ? [{ provider: item.provider, displayName: item.displayName, startUrl }]
          : []
      })
      this.authProviders = providers
      return {
        publicSignup: settings.publicSignup,
        providers: providers.map(({ provider, displayName }) => ({ provider, displayName })),
        ssoAvailable: Boolean(this.ssoLogin)
      }
    },

    async signup(input) {
      const address = email(input?.email)
      const passwords = password(input, 6)
      if (
        typeof input.referralCode !== 'undefined' &&
        (typeof input.referralCode !== 'string' || input.referralCode.length > 32)
      )
        throw new ClientError('Invalid referral code.')
      await this.request('/api/auth/signup', {
        method: 'POST',
        auth: false,
        responseType: 'text',
        includeServerMessage: true,
        body: { user: { email: address }, ...passwords, referralCode: input.referralCode?.trim() || undefined }
      })
    },

    async requestPassword(input) {
      const result = await this.request('/api/auth/request-password', {
        method: 'POST',
        auth: false,
        includeServerMessage: true,
        body: { email: email(input?.email) }
      })
      if (result !== true) throw new ClientError('Could not send the password reset email.')
    },

    async resetPassword(input) {
      const passwords = password(input, 8)
      let link
      try {
        link = new URL(input?.link)
      } catch {
        /* Rejected below. */
      }
      const expected = new URL(`${this.config.webUrl.replace(/\/+$/, '')}/auth/reset-password`)
      const token = link?.searchParams.get('token')
      if (
        !link ||
        link.origin !== expected.origin ||
        link.pathname !== expected.pathname ||
        link.username ||
        link.password ||
        !token
      )
        throw new ClientError('Paste the complete password reset link from this service.')
      await this.request('/api/auth/reset-password', {
        method: 'POST',
        auth: false,
        responseType: 'text',
        includeServerMessage: true,
        body: { token, ...passwords }
      })
    },

    async loginSso(input) {
      if (!this.ssoLogin) throw new ClientError('Open the desktop app to use SSO.')
      if (this.authAttempt) throw new ClientError('A sign-in is already in progress.', 409)
      this.logout()
      const controller = new AbortController()
      this.authAttempt = controller
      const generation = this.generation
      try {
        await this.authOptions()
        const provider = this.authProviders.find((item) => item.provider === input?.provider)
        if (!provider) throw new ClientError('This SSO provider is no longer available.')
        const result = await this.ssoLogin({ ...provider, config: this.config, signal: controller.signal })
        if (generation !== this.generation || controller.signal.aborted)
          throw new ClientError('The session changed. Please retry.', 409)
        return await this.completeLogin(result, generation)
      } finally {
        if (this.authAttempt === controller) this.authAttempt = null
      }
    },

    cancelSso() {
      if (this.authAttempt) this.logout()
    }
  }
}

module.exports = { createAuthMethods, providerUrl }

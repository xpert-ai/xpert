# Desktop authentication

The sign-in screen includes email/password login, account creation, password recovery,
and the SSO providers configured for the selected Xpert service. All four desktop
languages are supported. Changing the service clears the form and invalidates pending
sign-in attempts.

## Registration and recovery

- `GET /api/auth/options` returns `{ publicSignup: boolean }`. Deploy this server change
  together with Desktop. Customer on-premises deployments hide account creation; the
  existing signup endpoint continues to enforce this policy independently of the UI.
- `POST /api/auth/signup` accepts the email, password/confirmation and optional referral
  code. Successful registration directs the user to verify their email before signing in.
- `POST /api/auth/request-password` sends the existing platform reset email. Users can
  follow its browser link or choose “I already have a reset link” in Desktop and paste
  that complete link. Desktop accepts only the configured web origin and reset path,
  then submits the token and new password to `POST /api/auth/reset-password`.
- Public requests use the configured web origin and carry no existing account or
  organization headers. Passwords and reset links are never persisted. Server validation
  errors remain visible; mutations are not automatically replayed.
- Failed authentication discovery leaves password login and recovery available, with
  a retry action for registration/SSO options.

## SSO

`GET /api/auth/sso/providers` supplies the available provider IDs, display names and
start addresses. Desktop accepts start addresses only on the configured API/web origins.
The renderer receives provider IDs and display names; it cannot supply a login URL.

The native host opens the selected provider in a fresh, nonpersistent Electron session.
The window has no desktop preload or Node access, denies permissions, downloads and
popups, and applies the existing certificate policy only to configured service hosts.
Providers must support redirects in this window and preserve the platform's `returnTo`
parameter through their OAuth state and any account-binding/registration pages. Providers
that require a system browser or popup flow need a separate authorization adapter.

Each attempt generates a random `returnTo` marker. Only a top-level navigation to the
configured web base's `/sign-in/success` with that marker and all expected credential
fields can complete the attempt. The host intercepts the navigation before loading the
callback page, verifies the account through `/api/mobile/bootstrap`, and then uses the
existing encrypted credential storage. Account tokens never enter desktop IPC results.
Closing the window, cancelling, timing out (10 minutes), signing out or changing services
invalidates the attempt. Late callbacks/bootstrap responses cannot restore the session.
The browser development preview displays configured SSO options but directs users to
the native app to authenticate.

## Validation

From `apps/desktop`:

```sh
node --test tests/auth.test.cjs tests/auth-window.test.cjs tests/login.test.cjs tests/service.test.cjs tests/i18n.test.cjs tests/audio-capture/lifecycle.test.cjs
corepack pnpm exec tsc --noEmit
corepack pnpm exec vite build
corepack pnpm test:auth:native
```

The native check uses an isolated profile and fake local provider, without real accounts
or Keychain access. It checks redirects, cancellation, closure, timeout and sandbox
preferences. It does not establish compatibility with a live identity provider.
Also verify a configured provider's real login, account binding, rejection and expired
session, plus real verification/reset emails, before releasing.

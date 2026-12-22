const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { resolveUpdateTarget, metadataName } = require('../electron/updates/config.cjs')
const { getReleaseSources } = require('../electron/updates/release.cjs')
const { DesktopUpdater } = require('../electron/updates/controller.cjs')
const { createUpdateMenuAction } = require('../electron/updates/menu.cjs')

test('only an Intel binary translated on macOS moves to Apple silicon', () => {
  for (const [platform, arch, translated, expected] of [
    ['darwin', 'x64', true, 'arm64'],
    ['darwin', 'x64', false, 'x64'],
    ['darwin', 'x64', undefined, 'x64'],
    ['darwin', 'arm64', false, 'arm64'],
    ['win32', 'x64', true, 'x64'],
    ['linux', 'x64', true, 'x64']
  ]) {
    assert.deepEqual(resolveUpdateTarget(platform, arch, translated), {
      platform,
      arch: expected,
      macMigration: expected !== arch
    })
  }
})

function fixture(t, { oss = '1.1.0', github = oss, transform, openInstaller, enabled = true } = {}) {
  const target = resolveUpdateTarget('darwin', 'x64', true)
  const mirrorDomain = 'download.example.org'
  const metadata = metadataName(target.platform, target.arch)
  const fetcher = async (url) => {
    if (url.endsWith('/cdn-cgi/trace')) return new Response('h=www.cloudflare.com\nloc=CN')
    if (url.includes(mirrorDomain))
      return Response.json({
        schema: 1,
        tag: 'desktop-v' + oss,
        feeds: { [metadata]: 'desktop-v' + oss, 'desktop-x64-mac.yml': 'desktop-v9.0.0' }
      })
    return Response.json([
      { tag_name: 'desktop-v' + github, draft: false, prerelease: false, assets: [{ name: metadata }] }
    ])
  }
  const calls = [],
    states = []
  const updater = new EventEmitter()
  let selected
  updater.setFeedURL = (feed) => {
    selected = feed
    calls.push(feed.channel)
  }
  updater.checkForUpdates = async () => {
    const version = selected.url.split('/').at(-2).slice(9)
    const url = `Bosi-${version}-mac-arm64.zip`
    const info = { version, path: url, files: [{ url, size: 105, sha512: Buffer.alloc(64).toString('base64') }] }
    transform?.(info, selected.url)
    return { isUpdateAvailable: version !== '1.0.0', updateInfo: info }
  }
  updater.downloadUpdate = async () => {
    calls.push('download')
    updater.emit('update-downloaded', { version: '1.1.0' })
  }
  updater.quitAndInstall = () => calls.push('install')
  const updates = new DesktopUpdater({
    updater,
    enabled,
    currentVersion: '1.0.0',
    macMigration: target.macMigration,
    getSources: () => getReleaseSources({ ...target, mirrorDomain, fetcher }),
    openInstaller: openInstaller ?? (async (url) => calls.push(url))
  })
  updates.on('state', (s) => states.push(s))
  t.after(() => updates.dispose())
  return { updates, calls, states, updater }
}

test('an in-place migration uses only the native feed and requires distinct download and restart actions', async (t) => {
  const { updates, calls, states } = fixture(t)
  assert.equal((await updates.check()).status, 'available')
  assert.equal(states.at(-1).promptMigration, true)
  assert.equal(updates.snapshot().promptMigration, undefined)
  assert.deepEqual(calls, ['desktop-arm64'])
  assert.equal((await updates.download()).status, 'downloaded')
  assert.deepEqual(calls, ['desktop-arm64', 'download'])
  await updates.install()
  assert.deepEqual(calls, ['desktop-arm64', 'download', 'install'])
})

test('same version offers a fixed DMG on demand, coalesces clicks and never invokes quitAndInstall', async (t) => {
  const { updates, calls, states } = fixture(t, { oss: '1.0.0' })
  assert.equal((await updates.check()).status, 'manual')
  await updates.check()
  assert.equal(states.filter((s) => s.promptMigration).length, 1)
  assert.deepEqual(calls, ['desktop-arm64', 'desktop-arm64'])
  await Promise.all([updates.download(), updates.download()])
  assert.equal((await updates.install()).status, 'manual')
  assert.deepEqual(calls.slice(2), ['https://download.example.org/bosi/desktop-v1.0.0/Bosi-1.0.0-mac-arm64.dmg'])
  assert.doesNotMatch(JSON.stringify(states), /https:/)
})

test('manual checks find a newer native build on GitHub even when OSS has the current version', async (t) => {
  const { updates, calls, states } = fixture(t, { oss: '1.0.0', github: '1.1.0' })
  assert.equal((await updates.check({ manual: true })).status, 'available')
  assert.deepEqual(calls, ['desktop-arm64', 'desktop-arm64'])
  assert.ok(!states.some((s) => s.promptMigration))
})

test('wrong, ambiguous, unsigned-digest or downgraded files never become migration downloads', async (t) => {
  for (const transform of [
    (info) => {
      info.files[0].url = 'Bosi-1.1.0-mac-x64.zip'
    },
    (info) => {
      info.path = 'https://example.org/untrusted.zip'
    },
    (info) => {
      info.files[0].sha512 = ''
    },
    (info) => {
      info.files.push(info.files[0])
    },
    (info) => {
      info.files[0].size = 0
    }
  ]) {
    const { updates, calls } = fixture(t, { transform })
    assert.equal((await updates.check()).status, 'error')
    await updates.download()
    assert.deepEqual(calls, ['desktop-arm64', 'desktop-arm64'])
  }
  for (const options of [{ oss: '0.9.0' }, { enabled: false }]) {
    const { updates, calls } = fixture(t, options)
    await updates.check()
    await updates.download()
    assert.ok(calls.every((entry) => entry === 'desktop-arm64'))
  }
})

test('invalid mirror metadata falls back to the matching GitHub installer and surfaces a retryable browser failure', async (t) => {
  const links = []
  const { updates } = fixture(t, {
    oss: '1.0.0',
    transform: (info, url) => {
      if (url.includes('download.example.org')) info.files = []
    },
    openInstaller: async (url) => {
      links.push(url)
      if (links.length === 1) throw new Error('Browser unavailable')
    }
  })
  const dialogs = []
  const check = createUpdateMenuAction({
    updates,
    t: (key) => key,
    showMessageBox: async (dialog) => {
      dialogs.push(dialog)
      return { response: 1 }
    }
  })
  await check()
  assert.equal(updates.snapshot().operation, 'manual')
  assert.deepEqual(dialogs[0].buttons, ['Close', 'Download DMG'])
  assert.match(dialogs[0].detail, /Rosetta/)
  await check()
  assert.equal(updates.snapshot().status, 'manual')
  assert.equal(dialogs[1].type, 'error')
  assert.deepEqual(
    links,
    Array(2).fill('https://github.com/xpert-ai/xpert/releases/download/desktop-v1.0.0/Bosi-1.0.0-mac-arm64.dmg')
  )
})

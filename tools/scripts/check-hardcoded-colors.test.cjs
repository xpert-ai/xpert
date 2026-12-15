const assert = require('node:assert/strict')
const { execFileSync, spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')

test('large unrelated bundles cannot overflow the color check or hide a UI regression', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xpert-color-check-'))
  const script = path.join(__dirname, 'check-hardcoded-colors.cjs')
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  const check = (...args) => spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8' })
  try {
    git('init')
    git('config', 'user.name', 'Color checker test')
    git('config', 'user.email', 'test@example.invalid')
    git('config', 'core.hooksPath', path.join(root, 'no-hooks'))
    fs.mkdirSync(path.join(root, 'apps/cloud/src'), { recursive: true })
    fs.writeFileSync(path.join(root, 'apps/cloud/src/fixture.html'), '<p>Initial</p>\n')
    git('add', '.')
    git('commit', '-m', 'fixture')
    fs.mkdirSync(path.join(root, 'packages/plugins/fixture/remote-components/view'), { recursive: true })
    fs.writeFileSync(
      path.join(root, 'packages/plugins/fixture/remote-components/view/app.js'),
      `/*${'x'.repeat(11 * 1024 * 1024)}*/`
    )
    fs.writeFileSync(path.join(root, 'apps/cloud/src/fixture.html'), '<p class="text-foreground">Allowed</p>\n')
    git('add', '.')
    const accepted = check('--staged')
    assert.equal(accepted.status, 0, accepted.stderr || accepted.stdout)
    fs.writeFileSync(path.join(root, 'apps/cloud/src/fixture.html'), '<p class="text-red-500">Regression</p>\n')
    assert.equal(check('--staged').status, 0, 'The staged check must ignore unstaged content')
    const working = check()
    assert.equal(working.status, 1)
    assert.match(working.stdout + working.stderr, /text-red-500/)
    git('add', 'apps/cloud/src/fixture.html')
    const rejected = check('--staged')
    assert.equal(rejected.status, 1)
    assert.match(rejected.stdout + rejected.stderr, /apps\/cloud\/src\/fixture.html/)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

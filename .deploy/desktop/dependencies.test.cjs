const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { packages, forbidden, prepare, checkInstalled, checkRuntimeImports } = require('./dependencies.cjs')
test('Desktop bundles may only leave Node builtins and app runtime dependencies external', () => {
  const desktop = require('../../apps/desktop/package.json')
  const output = (...names) => ({ imports: names.map((path) => ({ path, external: true })) })
  const outputs = { 'index.cjs.js': output('node:crypto', 'path', 'zod/v3', '@xpert-ai/desktop-protocol') }
  checkRuntimeImports({ outputs }, desktop.dependencies)
  for (const missing of ['short-unique-id', '@xpert-ai/chatkit-types', 'zod-extra']) {
    const files = { ...outputs, 'index.esm.js': output(missing) }
    assert.throws(() => checkRuntimeImports({ outputs: files }, desktop.dependencies), {
      message: new RegExp(`index.esm.js imports ${missing} outside Desktop runtime dependencies`)
    })
  }
})
test('Desktop lock selects only four required workspace packages and excludes server modules', () => {
  const lock = fs.readFileSync(path.join(__dirname, 'pnpm-lock.yaml'), 'utf8')
  const importers = lock.split('\nimporters:\n')[1].split('\npackages:\n')[0]
  assert.deepEqual(
    [...importers.matchAll(/^ {2}([^\s].*):$/gm)].map((match) => match[1]).sort(),
    ['.', ...packages].sort()
  )
  for (const name of forbidden) assert.equal(new RegExp(`^  ['"]?${name}@`, 'm').test(lock), false, name)
})
test('manifest workspace does not contain API, backend source or prebuilt output', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-deps-test-'))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  prepare(directory)
  assert.match(fs.readFileSync(path.join(directory, 'pnpm-workspace.yaml'), 'utf8'), /^allowUnusedPatches: true$/m)
  for (const dir of packages) assert.deepEqual(fs.readdirSync(path.join(directory, dir)), ['package.json'])
  for (const dir of ['apps/api', 'packages/server-ai', 'packages/plugins'])
    assert.equal(fs.existsSync(path.join(directory, dir)), false)
})
test('isolated builds include shared client sources without copying unrelated libraries or build output', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-source-test-'))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  const source = path.join(directory, 'source')
  const destination = path.join(directory, 'build')
  const write = (file, value = '{}') => {
    const target = path.join(source, file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, value)
  }
  for (const file of [
    '.deploy/desktop/package.json',
    '.deploy/desktop/pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'patches/runtime.patch',
    '.npmrc',
    'tsconfig.base.json'
  ])
    write(file)
  for (const dir of packages) write(`${dir}/package.json`)
  const client = 'libs/template-installation/client.ts'
  const contents = fs.readFileSync(path.join(__dirname, '../..', client), 'utf8')
  write(client, contents)
  const dateTime = 'libs/utils/date-time.ts'
  const dateTimeContents = fs.readFileSync(path.join(__dirname, '../..', dateTime), 'utf8')
  write(dateTime, dateTimeContents)
  for (const dir of ['dist', 'node_modules', '.local']) write(`libs/template-installation/${dir}/stale.js`)
  write('libs/unrelated/index.ts')
  write('packages/server-ai/src/index.ts')
  write('packages/plugin-sdk/src/lib/agent/runtime/process-supervisor.ts')

  prepare(destination, true, source)

  assert.equal(fs.readFileSync(path.join(destination, 'patches/runtime.patch'), 'utf8'), '{}')
  assert.match(fs.readFileSync(path.join(destination, 'pnpm-workspace.yaml'), 'utf8'), /^allowUnusedPatches: true$/m)
  assert.equal(fs.readFileSync(path.join(destination, client), 'utf8'), contents)
  assert.equal(fs.readFileSync(path.join(destination, dateTime), 'utf8'), dateTimeContents)
  assert.deepEqual(fs.readdirSync(path.join(destination, 'libs')), ['template-installation', 'utils'])
  assert.deepEqual(fs.readdirSync(path.join(destination, 'libs/template-installation')), ['client.ts'])
  for (const dir of ['packages/server-ai', 'packages/plugin-sdk'])
    assert.equal(fs.existsSync(path.join(destination, dir)), false)
})
test('installed Desktop dependencies cannot include the old native PTY dependency', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-installed-test-'))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  const module = path.join(directory, 'node_modules/node-pty')
  fs.mkdirSync(module, { recursive: true })
  fs.writeFileSync(path.join(module, 'package.json'), '{"name":"node-pty"}')
  assert.throws(() => checkInstalled(directory), /must not install node-pty/)
})

const assert = require('node:assert/strict')
const { test } = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { createRequire } = require('node:module')
const { packages, prepareManifestWorkspace, prepareRuntime, runtimeManifest } = require('./dependencies.cjs')

test('the API image can bundle Assistant settings with the workspace QR code dependency', () => {
  const workspace = require('../../package.json')
  const build = require('./package.json')
  assert.ok(workspace.dependencies.qrcode)
  assert.equal(build.dependencies.qrcode, workspace.dependencies.qrcode)
})

test('relocated API libraries can resolve SDK subpath exports in local and Docker builds', (t) => {
  for (const manifestFile of ['../../package.json', './package.json']) {
    const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, manifestFile)))
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'api-sdk-subpath-'))
    t.after(() => fs.rmSync(root, { recursive: true, force: true }))
    const sdk = path.join(root, 'packages/plugin-sdk/dist')
    const source = path.join(root, 'packages/server-ai/src/analysis.js')
    const compiled = path.join(root, 'dist/packages/server-ai/src/analysis.js')
    fs.mkdirSync(sdk, { recursive: true })
    fs.mkdirSync(path.dirname(source), { recursive: true })
    fs.mkdirSync(path.dirname(compiled), { recursive: true })
    fs.writeFileSync(
      path.join(sdk, 'package.json'),
      JSON.stringify({
        name: '@xpert-ai/plugin-sdk',
        exports: { './analytics': { types: './analytics.d.ts', default: './analytics.cjs.js' } }
      })
    )
    fs.writeFileSync(path.join(sdk, 'analytics.cjs.js'), 'exports.analytics = "compiled SDK export"')
    const link = (directory) => {
      fs.mkdirSync(path.join(directory, 'node_modules/@xpert-ai'), { recursive: true })
      fs.symlinkSync(sdk, path.join(directory, 'node_modules/@xpert-ai/plugin-sdk'), 'junction')
    }
    // pnpm's source-package link is no longer an ancestor of the relocated JS.
    link(path.join(root, 'packages/server-ai'))
    if (manifest.dependencies['@xpert-ai/plugin-sdk'] === 'workspace:*') link(root)
    const request = '@xpert-ai/plugin-sdk/analytics'
    assert.equal(createRequire(source)(request).analytics, 'compiled SDK export')
    assert.equal(createRequire(compiled)(request).analytics, 'compiled SDK export', manifestFile)
    assert.equal(createRequire(compiled).resolve(request), fs.realpathSync(path.join(sdk, 'analytics.cjs.js')))
  }
})

test('API workspace dependencies are included in deployment and the Docker install layer', () => {
  const root = path.resolve(__dirname, '../..')
  const manifests = new Map(
    packages.map((dir) => [JSON.parse(fs.readFileSync(path.join(root, dir, 'package.json'))).name, dir])
  )
  const dockerfile = fs.readFileSync(path.join(__dirname, 'Dockerfile'), 'utf8')
  for (const dir of packages) {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, dir, 'package.json')))
    for (const [name, version] of Object.entries({ ...manifest.dependencies, ...manifest.peerDependencies })) {
      if (!version.startsWith('workspace:')) continue
      assert.ok(manifests.has(name), `${manifest.name} requires missing runtime workspace ${name}`)
    }
    assert.ok(dockerfile.includes(` ${dir}/package.json ./`), `Docker install layer is missing ${dir}`)
  }
})

test('production root resolves JavaScript-only workspace modules externalized by the API bundle', () => {
  const root = path.resolve(__dirname, '../..')
  const production = JSON.parse(fs.readFileSync(path.join(__dirname, 'package-prod.json')))
  for (const dir of packages) {
    if (fs.existsSync(path.join(root, dir, 'project.json'))) continue
    const manifest = JSON.parse(fs.readFileSync(path.join(root, dir, 'package.json')))
    assert.equal(production.dependencies[manifest.name], 'workspace:*', `${manifest.name} must resolve from main.js`)
  }
})

test('runtime dependencies retain source protocols and compiler entry points', () => {
  const source = {
    name: 'example',
    version: '1.0.0',
    dependencies: { chatkit: 'catalog:', local: 'workspace:*' },
    devDependencies: { compiler: '1.0.0' },
    peerDependencies: { react: '>=18' },
    peerDependenciesMeta: { react: { optional: true } }
  }
  const built = {
    name: 'example',
    version: '1.0.0',
    main: './src/index.js',
    exports: { '.': './src/index.js' },
    dependencies: { chatkit: '0.6.3', local: '1.0.0' }
  }
  const result = runtimeManifest(source, built)
  assert.deepEqual(result.dependencies, source.dependencies)
  assert.deepEqual(result.devDependencies, source.devDependencies)
  assert.deepEqual(result.peerDependenciesMeta, source.peerDependenciesMeta)
  assert.deepEqual(result.exports, built.exports)
  assert.equal(result.main, built.main)
  assert.equal(result.optionalDependencies, undefined)
  assert.equal(built.dependencies.chatkit, '0.6.3')
})

test('mismatched build artifacts fail before assembly', () => {
  const source = { name: 'example', version: '1.0.0' }
  assert.throws(() => runtimeManifest(source, { ...source, version: '0.9.0' }), /Rebuild example/)
  assert.throws(() => runtimeManifest(source, { ...source, name: 'other' }), /Rebuild example/)
})

test('compiler-added dependencies require a source declaration and lock update', () => {
  const source = { name: 'example', version: '1.0.0' }
  assert.throws(
    () => runtimeManifest(source, { ...source, optionalDependencies: { newRuntime: '1.0.0' } }),
    /Declare example optionalDependencies.newRuntime/
  )
})

function fixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'api-dependency-test-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const root = path.join(base, 'source')
  const write = (name, data) => {
    const file = path.join(root, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data))
  }
  for (const dir of packages) {
    const nested = ['packages/contracts', 'packages/plugin-sdk', 'packages/plugins/cli-model-profiles'].includes(dir)
    const source = { name: dir, version: '1.0.0', dependencies: { chatkit: 'catalog:' } }
    if (nested) source.publishConfig = { directory: 'dist' }
    if (dir === 'packages/desktop-protocol') source.files = ['index.js', 'index.d.ts']
    write(`${dir}/package.json`, source)
    if (source.files) {
      for (const file of source.files) write(`${dir}/${file}`, '// protocol')
    } else {
      const output = nested ? `${dir}/dist` : `dist/${dir}`
      write(`${dir}/project.json`, { targets: { build: { options: { outputPath: output } } } })
      write(`${output}/package.json`, { ...source, main: './index.js', dependencies: { chatkit: '0.6.3' } })
      write(`${output}/index.js`, '// compiled')
    }
  }
  write('.deploy/api/package.json', { name: 'api-build', dependencies: { compiler: '1.0.0' } })
  write('apps/api/package.json', { name: 'api', dependencies: { core: '1.0.0' } })
  write('.deploy/api/package-prod.json', { name: 'api-production', dependencies: { chatkit: 'catalog:' } })
  write('.deploy/api/pnpm-lock.build.yaml', 'build-lock')
  write('.deploy/api/pnpm-lock.production.yaml', 'production-lock')
  write('dist/apps/api/main.js', '// API')
  write('dist/apps/api/node_modules/stale/index.js', '// must not copy')
  write('pnpm-workspace.yaml', 'catalog: {}')
  write('patches/runtime.patch', 'reviewed patch')
  write('.npmrc', 'node-linker=hoisted')
  write('tsconfig.base.json', {})
  return { root, destination: path.join(base, 'runtime'), write }
}

test('each installation profile selects its own manifest and lock', (t) => {
  const { root, destination } = fixture(t)
  for (const stage of ['build', 'production']) {
    const target = path.join(destination, stage)
    prepareManifestWorkspace(stage, target, root)
    assert.equal(JSON.parse(fs.readFileSync(path.join(target, 'package.json'))).name, `api-${stage}`)
    assert.equal(fs.readFileSync(path.join(target, 'pnpm-lock.yaml'), 'utf8'), `${stage}-lock`)
    assert.equal(fs.readFileSync(path.join(target, 'patches/runtime.patch'), 'utf8'), 'reviewed patch')
    for (const dir of packages) assert.ok(fs.existsSync(path.join(target, dir, 'package.json')))
    assert.equal(fs.existsSync(path.join(target, 'apps/api/package.json')), stage === 'build')
  }
})

test('runtime assembly preserves nested publish roots, legacy paths, and direct JS packages', (t) => {
  const { root, destination } = fixture(t)
  prepareRuntime(destination, root)
  assert.equal(fs.readFileSync(path.join(destination, 'pnpm-lock.yaml'), 'utf8'), 'production-lock')
  assert.equal(fs.readFileSync(path.join(destination, 'patches/runtime.patch'), 'utf8'), 'reviewed patch')
  assert.ok(!fs.existsSync(path.join(destination, 'node_modules')))
  for (const file of [
    'main.js',
    'packages/contracts/dist/index.js',
    'packages/plugin-sdk/dist/index.js',
    'packages/plugins/cli-model-profiles/dist/index.js',
    'packages/plugins/github-integration/index.js',
    'dist/packages/plugins/github-integration/index.js',
    'packages/server-ai/index.js',
    'dist/packages/server-ai/index.js',
    'packages/desktop-protocol/index.js'
  ]) {
    assert.ok(fs.existsSync(path.join(destination, file)), file)
  }
  for (const dir of packages) {
    const manifest = JSON.parse(fs.readFileSync(path.join(destination, dir, 'package.json')))
    assert.equal(manifest.dependencies.chatkit, 'catalog:')
  }
  assert.throws(() => prepareRuntime(destination, root), /must not exist/)
})

test('missing compiler output is rejected instead of shipping source-only packages', (t) => {
  const { root, destination } = fixture(t)
  fs.rmSync(path.join(root, 'dist/packages/server-ai'), { recursive: true })
  assert.throws(() => prepareRuntime(destination, root), /ENOENT/)
})

const retiredProject = 'packages/plugins/coding-project'

test('the retired Coding Project package stays out of the workspace and API build', () => {
  const root = path.resolve(__dirname, '../..')
  assert.equal(fs.existsSync(path.join(root, retiredProject, 'package.json')), false)
  const { paths } = require('../../tsconfig.base.json').compilerOptions
  assert.equal(Object.hasOwn(paths, '@xpert-ai/plugin-coding-project'), false)
  for (const file of ['pnpm-lock.yaml', '.deploy/api/Dockerfile']) {
    assert.equal(fs.readFileSync(path.join(root, file), 'utf8').includes(retiredProject), false, file)
  }
})

test('runtime assembly ignores stale Coding Project artifacts from an earlier build', (t) => {
  const { root, destination, write } = fixture(t)
  const layouts = [retiredProject, `dist/${retiredProject}`]
  for (const layout of layouts) write(`${layout}/index.js`, '// stale plugin')
  prepareRuntime(destination, root)
  assert.equal(packages.includes(retiredProject), false)
  for (const layout of layouts) assert.equal(fs.existsSync(path.join(destination, layout)), false)
})

test('runtime assembly carries Skill Engineering views and isolated evaluators in both lookup layouts', (t) => {
  const { root, destination, write } = fixture(t)
  const dir = 'packages/plugins/skill-engineering'
  const assets = {
    '.xpertai-plugin/plugin.json': '{"name":"skill-engineering"}',
    'remote-components/workbench/app.js': '// compiled Workbench',
    'remote-components/workbench/app.css': '/* compiled theme */',
    'sandbox-actions/evaluate/action.json': '{"id":"skill-engineering.evaluate"}',
    'sandbox-actions/evaluate/bundle/runner.mjs': '// isolated evaluator'
  }
  for (const [file, content] of Object.entries(assets)) write(`dist/${dir}/${file}`, content)
  prepareRuntime(destination, root)
  for (const layout of [dir, `dist/${dir}`]) {
    assert.equal(fs.readFileSync(path.join(destination, layout, 'index.js'), 'utf8'), '// compiled')
    for (const [file, content] of Object.entries(assets)) {
      assert.equal(fs.readFileSync(path.join(destination, layout, file), 'utf8'), content)
    }
  }
})

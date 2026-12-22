// Build contracts from source in the isolated workspace; never reuse local dist files.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join } from 'node:path'
import { build } from 'esbuild'
import { checkRuntimeImports } from './dependencies.cjs'
const require = createRequire(import.meta.url)
const run = (file, args, cwd = process.cwd()) =>
  execFileSync(process.execPath, [file, ...args], { cwd, stdio: 'inherit' })
run(require.resolve('typescript/bin/tsc'), ['--project', '.deploy/desktop/tsconfig.contracts.json'])
const { main, additionalEntryPoints = [] } = JSON.parse(readFileSync('packages/contracts/project.json', 'utf8')).targets
  .build.options
const manifest = JSON.parse(readFileSync('packages/contracts/package.json', 'utf8'))
const desktop = JSON.parse(readFileSync('apps/desktop/package.json', 'utf8'))
// pnpm links Desktop directly to dist, so its package entries are relative to dist.
manifest.types = './index.d.ts'
for (const entry of [main, ...additionalEntryPoints]) {
  const name = basename(entry, '.ts')
  for (const format of ['cjs', 'esm']) {
    const { metafile } = await build({
      entryPoints: [entry],
      bundle: true,
      platform: 'node',
      format,
      // Electron packages the linked dist directory without the build workspace's dependencies.
      // Bundle its imports and share the host's Zod instance, including zod/v3.
      external: ['zod'],
      metafile: true,
      outfile: `packages/contracts/dist/${name}.${format}.js`
    })
    checkRuntimeImports(metafile, desktop.dependencies)
  }
  manifest.exports[entry === main ? '.' : `./${name}`] = {
    types: `./${name}.d.ts`,
    module: `./${name}.esm.js`,
    default: `./${name}.cjs.js`
  }
}
writeFileSync('packages/contracts/dist/package.json', JSON.stringify(manifest, null, 2) + '\n')
run('apps/desktop/scripts/build-audio-capture-native.mjs', [])
run('apps/desktop/scripts/build-computer-use.mjs', [])
run('apps/desktop/scripts/build-windows-shell.mjs', [])
const testDirectories = ['packages/desktop-protocol/test', 'apps/desktop/tests', 'apps/desktop/tests/audio-capture']
if (process.platform === 'darwin') testDirectories.push('apps/desktop/native/audio-capture')
const tests = testDirectories.flatMap((dir) =>
  readdirSync(dir)
    .filter((file) => file.endsWith('.test.cjs') && !(process.platform === 'win32' && file === 'shell-engine.test.cjs'))
    .map((file) => `${dir}/${file}`)
)
// POSIX and Windows each run their native engine suite as well as the portable suites.
run('--test', tests)
run(require.resolve('typescript/bin/tsc'), ['--noEmit', '--project', 'apps/desktop/tsconfig.json'])
run(
  join(dirname(require.resolve('vite/package.json')), 'bin/vite.js'),
  ['build'],
  new URL('../../apps/desktop', import.meta.url)
)

import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { STRICT_PLUGIN_PACKAGE, verifyCleanRuntimeLoad, verifyPluginPackage } from './verify-plugin-packages.mjs'

async function createFixture() {
  const root = await mkdtemp(join(tmpdir(), 'xpert-plugin-package-test-'))
  const source = join(root, 'source')
  const dist = join(root, 'dist')
  await mkdir(source, { recursive: true })
  await mkdir(dist, { recursive: true })
  const packageJson = {
    name: '@xpert-test/strict-plugin',
    version: '1.0.0',
    ...STRICT_PLUGIN_PACKAGE
  }
  await writeFile(join(source, 'package.json'), JSON.stringify(packageJson, null, 2))
  await writeFile(join(dist, 'package.json'), JSON.stringify(packageJson, null, 2))
  await writeFile(join(dist, 'index.cjs.js'), "module.exports = { meta: { name: '@xpert-test/strict-plugin' } }\n")
  await writeFile(join(dist, 'index.esm.js'), "export default { meta: { name: '@xpert-test/strict-plugin' } }\n")
  await writeFile(join(dist, 'index.d.ts'), 'export default unknown\n')
  return { root, source, dist, packageJson }
}

test('validates the strict package contract and loads both module formats in a clean process', async () => {
  const fixture = await createFixture()
  try {
    await verifyPluginPackage({ packageRoot: fixture.source, distRoot: fixture.dist })
  } finally {
    await rm(fixture.root, { recursive: true, force: true })
  }
})

test('rejects a package that omits the exports map', async () => {
  const fixture = await createFixture()
  try {
    const packageJson = { ...fixture.packageJson, exports: undefined }
    await writeFile(join(fixture.dist, 'package.json'), JSON.stringify(packageJson, null, 2))
    await assert.rejects(
      verifyPluginPackage({ packageRoot: fixture.source, distRoot: fixture.dist, loadRuntime: false }),
      /invalid exports/
    )
  } finally {
    await rm(fixture.root, { recursive: true, force: true })
  }
})

test('rejects a package with a missing declared artifact', async () => {
  const fixture = await createFixture()
  try {
    await rm(join(fixture.dist, 'index.esm.js'))
    await assert.rejects(
      verifyPluginPackage({ packageRoot: fixture.source, distRoot: fixture.dist, loadRuntime: false }),
      /missing \.\/index\.esm\.js/
    )
  } finally {
    await rm(fixture.root, { recursive: true, force: true })
  }
})

test('clean runtime probe loads a package by its exports map', async () => {
  const fixture = await createFixture()
  try {
    await verifyCleanRuntimeLoad(fixture.dist, fixture.packageJson.name)
  } finally {
    await rm(fixture.root, { recursive: true, force: true })
  }
})

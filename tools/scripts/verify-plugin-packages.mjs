import assert from 'node:assert/strict'
import { execFile as execFileCallback } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'

const execFile = promisify(execFileCallback)
const workspaceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

export const STRICT_PLUGIN_PACKAGE = Object.freeze({
  main: './index.cjs.js',
  module: './index.esm.js',
  types: './index.d.ts',
  exports: Object.freeze({
    '.': Object.freeze({
      types: './index.d.ts',
      import: './index.esm.js',
      require: './index.cjs.js'
    })
  })
})

const runtimeProbe = `
import { createRequire } from 'node:module'

const packageName = process.argv[2]
const requireFromProbe = createRequire(import.meta.url)
const cjs = requireFromProbe(packageName)
const esm = await import(packageName)
const cjsPlugin = cjs?.default ?? cjs
const esmPlugin = esm?.default ?? esm
if (cjsPlugin?.meta?.name !== packageName || esmPlugin?.meta?.name !== packageName) {
  throw new Error(
    \`Clean runtime load returned an invalid plugin identity for \${packageName}. CJS=\${cjsPlugin?.meta?.name ?? 'missing'}, ESM=\${esmPlugin?.meta?.name ?? 'missing'}\`
  )
}
`

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, 'utf8'))
}

function assertStrictManifest(packageJson, context) {
  assert.equal(packageJson.main, STRICT_PLUGIN_PACKAGE.main, `${context}: invalid main`)
  assert.equal(packageJson.module, STRICT_PLUGIN_PACKAGE.module, `${context}: invalid module`)
  assert.equal(packageJson.types, STRICT_PLUGIN_PACKAGE.types, `${context}: invalid types`)
  assert.deepEqual(packageJson.exports, STRICT_PLUGIN_PACKAGE.exports, `${context}: invalid exports`)
}

function assertArtifactFiles(packageRoot, packageJson, context) {
  for (const entry of [packageJson.main, packageJson.module, packageJson.types]) {
    assert.equal(entry.startsWith('./'), true, `${context}: artifact entry must be package-relative`)
    const filePath = resolve(packageRoot, entry)
    const relativePath = relative(resolve(packageRoot), filePath)
    assert.equal(relativePath !== '' && !relativePath.startsWith('..') && !isAbsolute(relativePath), true)
    assert.equal(existsSync(filePath), true, `${context}: missing ${entry}`)
  }
}

export async function verifyCleanRuntimeLoad(packageRoot, packageName) {
  const probeRoot = await mkdtemp(join(tmpdir(), 'xpert-plugin-runtime-probe-'))
  try {
    const packageDir = join(probeRoot, 'node_modules', ...packageName.split('/'))
    await mkdir(dirname(packageDir), { recursive: true })
    await symlink(packageRoot, packageDir, process.platform === 'win32' ? 'junction' : 'dir')
    const probeFile = join(probeRoot, 'runtime-probe.mjs')
    await writeFile(probeFile, runtimeProbe)
    const cleanEnv = { ...process.env }
    delete cleanEnv.NODE_PATH
    await execFile(process.execPath, [probeFile, packageName], {
      cwd: probeRoot,
      env: cleanEnv
    })
  } finally {
    await rm(probeRoot, { recursive: true, force: true })
  }
}

export async function verifyPluginPackage({ packageRoot, distRoot, loadRuntime = true }) {
  const sourcePackage = await readJson(join(packageRoot, 'package.json'))
  const distPackage = await readJson(join(distRoot, 'package.json'))
  const packageName = sourcePackage.name
  assert.equal(typeof packageName, 'string', `${packageRoot}: package name is required`)
  assert.equal(distPackage.name, packageName, `${packageName}: dist package name mismatch`)
  assertStrictManifest(sourcePackage, `${packageName}: source package`)
  assertStrictManifest(distPackage, `${packageName}: dist package`)
  assertArtifactFiles(distRoot, distPackage, `${packageName}: dist package`)
  if (loadRuntime) await verifyCleanRuntimeLoad(distRoot, packageName)
  return { packageName, distRoot }
}

export async function discoverPluginPackages(root = workspaceRoot) {
  const pluginsRoot = join(root, 'packages', 'plugins')
  const entries = await readdir(pluginsRoot, { withFileTypes: true })
  const packages = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const packageRoot = join(pluginsRoot, entry.name)
    const packageFile = join(packageRoot, 'package.json')
    const projectFile = join(packageRoot, 'project.json')
    try {
      const packageJson = await readJson(packageFile)
      const projectJson = await readJson(projectFile)
      if (!packageJson.xpert?.plugin) continue
      const outputPath = projectJson.targets?.build?.options?.outputPath
      if (typeof outputPath !== 'string') {
        throw new Error(`${packageJson.name}: build outputPath is required`)
      }
      packages.push({ packageRoot, distRoot: resolve(root, outputPath), packageName: packageJson.name })
    } catch (error) {
      if (error?.code === 'ENOENT') continue
      throw error
    }
  }
  return packages.sort((left, right) => left.packageName.localeCompare(right.packageName))
}

export async function verifyAllPluginPackages(root = workspaceRoot) {
  const packages = await discoverPluginPackages(root)
  for (const plugin of packages) await verifyPluginPackage(plugin)
  return packages
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const packages = await verifyAllPluginPackages()
  for (const plugin of packages) console.log(`Verified strict plugin package ${plugin.packageName}`)
  console.log(`Verified ${packages.length} strict plugin packages, including clean CJS/ESM runtime loading.`)
}

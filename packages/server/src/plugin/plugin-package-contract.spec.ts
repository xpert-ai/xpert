import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { normalizePluginPackage, PluginPackageNormalizer, STRICT_PLUGIN_PACKAGE } from './plugin-package-contract'

let fixtureRoot: string

describe('PluginPackageNormalizer', () => {
	beforeEach(() => {
		fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'xpert-plugin-normalizer-'))
	})

	afterEach(() => {
		fs.rmSync(fixtureRoot, { recursive: true, force: true })
	})

	it('normalizes strict v2 packages without changing their entrypoints', () => {
		const packageDir = createPackage('strict', {
			...STRICT_PLUGIN_PACKAGE,
			exports: STRICT_PLUGIN_PACKAGE.exports
		})

		const normalized = normalizePluginPackage(packageDir, readPackage(packageDir))

		expect(normalized.contract).toBe('strict-v2')
		expect(normalized.entrypoints).toEqual({
			cjs: './index.cjs.js',
			esm: './index.esm.js',
			types: './index.d.ts'
		})
	})

	it('exposes the normalizer as the staging boundary API', () => {
		const packageDir = createPackage('strict-api', {
			...STRICT_PLUGIN_PACKAGE,
			exports: STRICT_PLUGIN_PACKAGE.exports
		})

		expect(PluginPackageNormalizer.normalize(packageDir, readPackage(packageDir)).contract).toBe('strict-v2')
	})

	it('accepts the existing ESM legacy v1 shape used by xpert-plugins', () => {
		const packageDir = createPackage('legacy-esm', {
			type: 'module',
			main: './dist/index.js',
			module: './dist/index.js',
			types: './dist/index.d.ts',
			exports: {
				'.': {
					types: './dist/index.d.ts',
					import: './dist/index.js',
					default: './dist/index.js'
				}
			}
		})

		const normalized = normalizePluginPackage(packageDir, readPackage(packageDir))

		expect(normalized.contract).toBe('legacy-v1')
		expect(normalized.entrypoints).toEqual({
			cjs: undefined,
			esm: './dist/index.js',
			types: './dist/index.d.ts'
		})
	})

	it('accepts a CommonJS legacy v1 package with a package-relative main path', () => {
		const packageDir = createPackage('legacy-cjs', {
			main: 'dist/index.js',
			types: 'dist/index.d.ts'
		})

		const normalized = normalizePluginPackage(packageDir, readPackage(packageDir))

		expect(normalized.contract).toBe('legacy-v1')
		expect(normalized.entrypoints).toEqual({
			cjs: './dist/index.js',
			esm: undefined,
			types: './dist/index.d.ts'
		})
	})

	it('rejects legacy entries that escape the package root', () => {
		const packageDir = createPackage('legacy-unsafe', { main: '../outside.js' })

		expect(() => normalizePluginPackage(packageDir, readPackage(packageDir))).toThrow(/unsafe CommonJS entry/)
	})

	it('loads strict and legacy packages in clean Node processes without NODE_PATH', () => {
		const strictDir = createPackage('strict-runtime', {
			...STRICT_PLUGIN_PACKAGE,
			exports: STRICT_PLUGIN_PACKAGE.exports
		})
		fs.writeFileSync(
			path.join(strictDir, 'index.cjs.js'),
			"module.exports = { meta: { name: '@xpert-ai/plugin-strict-runtime' } }\n"
		)
		fs.writeFileSync(
			path.join(strictDir, 'index.esm.js'),
			"export default { meta: { name: '@xpert-ai/plugin-strict-runtime' } }\n"
		)
		const legacyDir = createPackage('legacy-runtime', {
			type: 'module',
			main: './dist/index.js',
			module: './dist/index.js',
			exports: { '.': { import: './dist/index.js', default: './dist/index.js' } }
		})
		fs.writeFileSync(
			path.join(legacyDir, 'dist', 'index.js'),
			"export default { meta: { name: '@xpert-ai/plugin-legacy-runtime' } }\n"
		)

		expect(() => runCleanRuntimeProbe(strictDir, '@xpert-ai/plugin-strict-runtime', true)).not.toThrow()
		expect(() => runCleanRuntimeProbe(legacyDir, '@xpert-ai/plugin-legacy-runtime', false)).not.toThrow()
	})
})

function createPackage(name: string, manifest: Record<string, unknown>) {
	const packageDir = path.join(fixtureRoot, name)
	fs.mkdirSync(path.join(packageDir, 'dist'), { recursive: true })
	fs.writeFileSync(
		path.join(packageDir, 'package.json'),
		JSON.stringify({ name: `@xpert-ai/plugin-${name}`, version: '1.0.0', ...manifest }, null, 2)
	)
	fs.writeFileSync(path.join(packageDir, 'index.cjs.js'), 'module.exports = {}\n')
	fs.writeFileSync(path.join(packageDir, 'index.esm.js'), 'export default {}\n')
	fs.writeFileSync(path.join(packageDir, 'index.d.ts'), 'export default unknown\n')
	fs.writeFileSync(path.join(packageDir, 'dist', 'index.js'), 'module.exports = {}\n')
	fs.writeFileSync(path.join(packageDir, 'dist', 'index.d.ts'), 'export default unknown\n')
	return packageDir
}

function readPackage(packageDir: string) {
	return JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8'))
}

function runCleanRuntimeProbe(packageDir: string, packageName: string, expectCjs: boolean) {
	const probeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'xpert-plugin-normalizer-probe-'))
	try {
		const packageLink = path.join(probeRoot, 'node_modules', ...packageName.split('/'))
		fs.mkdirSync(path.dirname(packageLink), { recursive: true })
		fs.symlinkSync(packageDir, packageLink, process.platform === 'win32' ? 'junction' : 'dir')
		const probe = path.join(probeRoot, 'probe.mjs')
		fs.writeFileSync(
			probe,
			`
import { createRequire } from 'node:module'
const requireFromProbe = createRequire(import.meta.url)
const esm = await import(${JSON.stringify(packageName)})
${
	expectCjs
		? `const cjs = requireFromProbe(${JSON.stringify(packageName)})
if ((cjs.default ?? cjs).meta.name !== ${JSON.stringify(packageName)}) throw new Error('CJS identity mismatch')`
		: ''
}
if ((esm.default ?? esm).meta.name !== ${JSON.stringify(packageName)}) throw new Error('ESM identity mismatch')
`
		)
		execFileSync(process.execPath, [probe], {
			cwd: probeRoot,
			env: { ...process.env, NODE_PATH: '' },
			stdio: 'pipe'
		})
	} finally {
		fs.rmSync(probeRoot, { recursive: true, force: true })
	}
}

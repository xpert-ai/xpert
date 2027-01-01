import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const mockAssets: { serverRoot: string; pluginPath?: string } = { serverRoot: '/tmp/xpert' }
jest.mock('@xpert-ai/server-config', () => ({ getConfig: () => ({ assetOptions: mockAssets }) }))

jest.mock('@xpert-ai/plugin-sdk', () => ({
	GLOBAL_ORGANIZATION_SCOPE: 'global',
	SYSTEM_GLOBAL_SCOPE: 'system:global',
	TENANT_GLOBAL_SCOPE_PREFIX: 'tenant:',
	TENANT_GLOBAL_SCOPE_SUFFIX: ':global',
	getTenantGlobalScopeKey: (tenantId: string) => `tenant:${tenantId}:global`,
	isTenantGlobalScopeKey: (value?: string | null) =>
		typeof value === 'string' && value.startsWith('tenant:') && value.endsWith(':global')
}))

const {
	getOrganizationPluginRoot,
	installOrganizationPlugins,
	readOrganizationManifest,
	stagePackageDirectoryPlugin,
	stageWorkspacePlugin,
	withOrganizationPluginStoreLock,
	writeOrganizationManifest
} = require('./organization-plugin.store')

const strictPackageContract = {
	main: './index.cjs.js',
	module: './index.esm.js',
	types: './index.d.ts',
	exports: {
		'.': {
			types: './index.d.ts',
			import: './index.esm.js',
			require: './index.cjs.js'
		}
	}
}

function createStrictPackageJson(name = '@xpert-ai/plugin-lark', extra: Record<string, unknown> = {}) {
	return {
		name,
		version: '0.0.1',
		...strictPackageContract,
		...extra,
		exports: strictPackageContract.exports
	}
}

describe('organization-plugin.store', () => {
	const originalWorkspaceRoots = process.env.PLUGIN_WORKSPACE_ROOTS
	let tempRoot: string
	let workspaceRoot: string
	let pluginRoot: string

	beforeEach(() => {
		delete mockAssets.pluginPath
		tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'xpert-plugin-store-'))
		workspaceRoot = path.join(tempRoot, 'workspace', 'plugin-lark')
		pluginRoot = path.join(tempRoot, 'plugins')

		fs.mkdirSync(path.join(workspaceRoot, 'dist'), { recursive: true })
		fs.writeFileSync(path.join(workspaceRoot, 'package.json'), JSON.stringify(createStrictPackageJson(), null, 2))
		fs.writeFileSync(path.join(workspaceRoot, 'dist', 'index.js'), 'module.exports = {}\n')
		fs.writeFileSync(path.join(workspaceRoot, 'index.cjs.js'), 'module.exports = {}\n')
		fs.writeFileSync(path.join(workspaceRoot, 'index.esm.js'), 'export default {}\n')
		fs.writeFileSync(path.join(workspaceRoot, 'index.d.ts'), 'export default unknown\n')
		const buildOutput = path.join(tempRoot, 'workspace', 'dist', 'plugin-lark')
		fs.mkdirSync(buildOutput, { recursive: true })
		fs.writeFileSync(path.join(buildOutput, 'package.json'), JSON.stringify(createStrictPackageJson(), null, 2))
		fs.writeFileSync(path.join(buildOutput, 'index.cjs.js'), 'module.exports = { compiled: true }\n')
		fs.writeFileSync(path.join(buildOutput, 'index.esm.js'), 'export default { compiled: true }\n')
		fs.writeFileSync(path.join(buildOutput, 'index.d.ts'), 'export default unknown\n')
		process.env.PLUGIN_WORKSPACE_ROOTS = fs.realpathSync(path.join(tempRoot, 'workspace'))
	})

	afterEach(() => {
		if (originalWorkspaceRoots == null) {
			delete process.env.PLUGIN_WORKSPACE_ROOTS
		} else {
			process.env.PLUGIN_WORKSPACE_ROOTS = originalWorkspaceRoots
		}
		fs.rmSync(tempRoot, { recursive: true, force: true })
	})

	it('resolves current configured plugin paths and preserves explicit root precedence', () => {
		expect(getOrganizationPluginRoot('org-1')).toBe('/tmp/xpert/plugins/org-1')
		mockAssets.pluginPath = path.join(tempRoot, 'isolated-plugins')
		expect(getOrganizationPluginRoot('org-1')).toBe(path.join(mockAssets.pluginPath, 'org-1'))
		expect(getOrganizationPluginRoot('org-1', { rootDir: pluginRoot })).toBe(path.join(pluginRoot, 'org-1'))
		mockAssets.pluginPath = path.join(tempRoot, 'updated-plugins')
		expect(getOrganizationPluginRoot('org-1')).toBe(path.join(mockAssets.pluginPath, 'org-1'))
	})

	it('keeps the Default Tenant global plugins in the legacy global folder', () => {
		expect(
			getOrganizationPluginRoot('global', {
				rootDir: pluginRoot,
				tenantId: 'tenant-default',
				defaultTenantId: 'tenant-default'
			})
		).toBe(path.join(pluginRoot, 'global'))
	})

	it('stores non-default tenant global plugins in a tenant-isolated folder', () => {
		expect(
			getOrganizationPluginRoot('global', {
				rootDir: pluginRoot,
				tenantId: 'tenant-other',
				defaultTenantId: 'tenant-default'
			})
		).toBe(path.join(pluginRoot, 'tenants', 'tenant-other', 'global'))
	})

	it('keeps organization plugin paths unchanged', () => {
		expect(
			getOrganizationPluginRoot('org-1', {
				rootDir: pluginRoot,
				tenantId: 'tenant-other',
				defaultTenantId: 'tenant-default'
			})
		).toBe(path.join(pluginRoot, 'org-1'))
	})

	it('stores system plugins in a singleton system folder', () => {
		expect(
			getOrganizationPluginRoot('global', {
				rootDir: pluginRoot,
				tenantId: 'tenant-other',
				defaultTenantId: 'tenant-default',
				scopeKey: 'system:global'
			})
		).toBe(path.join(pluginRoot, 'system_global'))
	})

	it('copies the workspace by default', async () => {
		const pluginDir = await stageWorkspacePlugin({
			organizationId: 'org-1',
			pluginName: '@xpert-ai/plugin-lark',
			expectedPackageName: '@xpert-ai/plugin-lark',
			workspacePath: workspaceRoot,
			rootDir: pluginRoot
		})

		const targetPackageDir = path.join(pluginDir, 'node_modules', '@xpert-ai', 'plugin-lark')
		expect(fs.lstatSync(targetPackageDir).isSymbolicLink()).toBe(false)
		expect(fs.existsSync(path.join(targetPackageDir, 'dist', 'index.js'))).toBe(true)
	})

	it('stages a legacy v1 package without rewriting its package manifest', async () => {
		const legacyManifest = {
			name: '@xpert-ai/plugin-lark',
			version: '0.0.1',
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
		}
		fs.writeFileSync(path.join(workspaceRoot, 'package.json'), JSON.stringify(legacyManifest, null, 2))
		fs.writeFileSync(
			path.join(workspaceRoot, 'dist', 'index.js'),
			"export default { meta: { name: '@xpert-ai/plugin-lark' } }\n"
		)
		fs.writeFileSync(path.join(workspaceRoot, 'dist', 'index.d.ts'), 'export default unknown\n')

		const pluginDir = await stagePackageDirectoryPlugin({
			organizationId: 'org-1',
			pluginName: '@xpert-ai/plugin-lark',
			expectedPackageName: '@xpert-ai/plugin-lark',
			packageDir: workspaceRoot,
			rootDir: pluginRoot
		})
		const targetPackageDir = path.join(pluginDir, 'node_modules', '@xpert-ai', 'plugin-lark')

		expect(JSON.parse(fs.readFileSync(path.join(targetPackageDir, 'package.json'), 'utf8'))).toEqual(legacyManifest)
		execFileSync(
			process.execPath,
			[
				'--input-type=module',
				'-e',
				`const loaded = await import(${JSON.stringify(
					`${pathToFileURL(path.join(targetPackageDir, 'dist', 'index.js')).href}?legacy-stage-test`
				)}); if (loaded.default.meta.name !== '@xpert-ai/plugin-lark') throw new Error('legacy identity mismatch')`
			],
			{ env: { ...process.env, NODE_PATH: '' }, stdio: 'pipe' }
		)
	})

	it('waits for the shared-volume staging lock before replacing a plugin', async () => {
		let entered!: () => void
		let release!: () => void
		const enteredPromise = new Promise<void>((resolve) => (entered = resolve))
		const releasePromise = new Promise<void>((resolve) => (release = resolve))
		const held = withOrganizationPluginStoreLock({ rootDir: pluginRoot }, async () => {
			entered()
			await releasePromise
		})
		await enteredPromise

		let settled = false
		const staging = stageWorkspacePlugin({
			organizationId: 'org-1',
			pluginName: '@xpert-ai/plugin-lark',
			expectedPackageName: '@xpert-ai/plugin-lark',
			workspacePath: workspaceRoot,
			rootDir: pluginRoot
		}).finally(() => {
			settled = true
		})

		await new Promise((resolve) => setTimeout(resolve, 25))
		expect(settled).toBe(false)
		release()
		await held
		await staging
		expect(settled).toBe(true)
	})

	it('keeps the previous runtime when archive preparation fails before atomic switch', async () => {
		const pluginDir = await stagePackageDirectoryPlugin({
			organizationId: 'org-1',
			pluginName: '@xpert-ai/plugin-lark',
			expectedPackageName: '@xpert-ai/plugin-lark',
			packageDir: workspaceRoot,
			rootDir: pluginRoot
		})
		const targetPackageDir = path.join(pluginDir, 'node_modules', '@xpert-ai', 'plugin-lark')
		const originalPath = process.env.PATH
		const fakeBin = path.join(tempRoot, 'failing-npm-bin')
		fs.mkdirSync(fakeBin, { recursive: true })
		fs.writeFileSync(path.join(fakeBin, 'npm'), '#!/usr/bin/env node\nprocess.exit(42)\n')
		fs.chmodSync(path.join(fakeBin, 'npm'), 0o755)
		process.env.PATH = `${fakeBin}${path.delimiter}${originalPath ?? ''}`
		fs.writeFileSync(
			path.join(workspaceRoot, 'package.json'),
			JSON.stringify(
				createStrictPackageJson('@xpert-ai/plugin-lark', {
					version: '0.0.2',
					dependencies: { 'xpert-failing-runtime': '1.0.0' }
				}),
				null,
				2
			)
		)

		try {
			await expect(
				stagePackageDirectoryPlugin({
					organizationId: 'org-1',
					pluginName: '@xpert-ai/plugin-lark',
					expectedPackageName: '@xpert-ai/plugin-lark',
					packageDir: workspaceRoot,
					rootDir: pluginRoot
				})
			).rejects.toThrow(/Failed to install runtime dependencies/)
		} finally {
			if (originalPath == null) delete process.env.PATH
			else process.env.PATH = originalPath
		}

		expect(JSON.parse(fs.readFileSync(path.join(targetPackageDir, 'package.json'), 'utf8')).version).toBe('0.0.1')
		expect(fs.readdirSync(pluginRoot).some((name) => name.includes('.previous-'))).toBe(false)
		expect(fs.readdirSync(pluginRoot).some((name) => name.includes('.staging-'))).toBe(false)
	})

	it('skips restaging when copied inputs have not changed', async () => {
		const options = {
			organizationId: 'org-1',
			pluginName: '@xpert-ai/plugin-lark',
			expectedPackageName: '@xpert-ai/plugin-lark',
			workspacePath: workspaceRoot,
			rootDir: pluginRoot
		}
		const pluginDir = await stageWorkspacePlugin(options)
		const targetPackageDir = path.join(pluginDir, 'node_modules', '@xpert-ai', 'plugin-lark')
		const sentinelPath = path.join(targetPackageDir, 'cache-hit-sentinel')
		fs.writeFileSync(sentinelPath, 'preserved on cache hit\n')

		await stageWorkspacePlugin(options)

		expect(fs.existsSync(sentinelPath)).toBe(true)

		fs.writeFileSync(path.join(workspaceRoot, 'dist', 'index.js'), 'module.exports = { changed: true }\n')
		await stageWorkspacePlugin(options)

		expect(fs.existsSync(sentinelPath)).toBe(false)
		expect(fs.readFileSync(path.join(targetPackageDir, 'dist', 'index.js'), 'utf8')).toContain('changed: true')

		const legacyOutputPath = path.join(pluginDir, 'legacy-dist', 'index.js')
		fs.mkdirSync(path.dirname(legacyOutputPath), { recursive: true })
		fs.writeFileSync(legacyOutputPath, 'stale legacy output\n')
		fs.rmSync(path.join(pluginDir, '.xpert-workspace-stage.json'))
		await stageWorkspacePlugin(options)

		expect(fs.existsSync(legacyOutputPath)).toBe(false)
	})

	it('copies monorepo build output beside the staged package for root index.cjs wrappers', async () => {
		const monorepoDist = path.join(tempRoot, 'workspace', 'dist', 'plugin-lark')
		fs.mkdirSync(monorepoDist, { recursive: true })
		fs.writeFileSync(path.join(monorepoDist, 'index.cjs.js'), 'module.exports = { compiled: true }\n')
		fs.writeFileSync(path.join(monorepoDist, 'index.esm.js'), 'export default { compiled: true }\n')
		fs.writeFileSync(path.join(monorepoDist, 'index.d.ts'), 'export default unknown\n')
		fs.writeFileSync(path.join(monorepoDist, 'package.json'), JSON.stringify(createStrictPackageJson(), null, 2))
		fs.writeFileSync(path.join(workspaceRoot, 'package.json'), JSON.stringify(createStrictPackageJson(), null, 2))

		const pluginDir = await stageWorkspacePlugin({
			organizationId: 'org-1',
			pluginName: '@xpert-ai/plugin-lark',
			expectedPackageName: '@xpert-ai/plugin-lark',
			workspacePath: workspaceRoot,
			rootDir: pluginRoot
		})

		expect(fs.existsSync(path.join(pluginDir, 'dist', 'plugin-lark', 'index.cjs.js'))).toBe(true)
		expect(fs.existsSync(path.join(pluginDir, 'node_modules', '@xpert-ai', 'plugin-lark', 'index.cjs.js'))).toBe(
			true
		)
		expect(require(path.join(pluginDir, 'node_modules', '@xpert-ai', 'plugin-lark'))).toEqual({ compiled: true })
	})

	it('resolves Nx outputPath from the monorepo root when allowed roots point at packages/plugins', async () => {
		const monorepoRoot = path.join(tempRoot, 'monorepo')
		const pluginsRoot = path.join(monorepoRoot, 'packages', 'plugins')
		workspaceRoot = path.join(pluginsRoot, 'plugin-lark')

		fs.mkdirSync(path.join(workspaceRoot, 'src'), { recursive: true })
		process.env.PLUGIN_WORKSPACE_ROOTS = fs.realpathSync(pluginsRoot)
		fs.writeFileSync(path.join(monorepoRoot, 'nx.json'), '{}\n')
		fs.writeFileSync(path.join(monorepoRoot, 'package.json'), JSON.stringify({ name: 'xpert-test' }, null, 2))
		fs.writeFileSync(path.join(workspaceRoot, 'package.json'), JSON.stringify(createStrictPackageJson(), null, 2))
		fs.writeFileSync(path.join(workspaceRoot, 'src', 'index.ts'), 'export default {}\n')
		fs.writeFileSync(
			path.join(workspaceRoot, 'project.json'),
			JSON.stringify(
				{
					name: 'plugin-lark',
					targets: {
						build: {
							options: {
								outputPath: 'dist/packages/plugins/plugin-lark'
							}
						}
					}
				},
				null,
				2
			)
		)
		const monorepoDist = path.join(monorepoRoot, 'dist', 'packages', 'plugins', 'plugin-lark')
		fs.mkdirSync(monorepoDist, { recursive: true })
		fs.writeFileSync(path.join(monorepoDist, 'index.cjs.js'), 'module.exports = { compiled: true }\n')
		fs.writeFileSync(path.join(monorepoDist, 'index.esm.js'), 'export default { compiled: true }\n')
		fs.writeFileSync(path.join(monorepoDist, 'index.d.ts'), 'export default unknown\n')
		fs.writeFileSync(path.join(monorepoDist, 'package.json'), JSON.stringify(createStrictPackageJson(), null, 2))

		const pluginDir = await stageWorkspacePlugin({
			organizationId: 'org-1',
			pluginName: '@xpert-ai/plugin-lark',
			expectedPackageName: '@xpert-ai/plugin-lark',
			workspacePath: workspaceRoot,
			rootDir: pluginRoot
		})

		expect(fs.existsSync(path.join(pluginDir, 'dist', 'packages', 'plugins', 'plugin-lark', 'index.cjs.js'))).toBe(
			true
		)
		const targetPackageDir = path.join(pluginDir, 'node_modules', '@xpert-ai', 'plugin-lark')
		expect(fs.existsSync(path.join(targetPackageDir, 'index.cjs.js'))).toBe(true)
		expect(fs.existsSync(path.join(targetPackageDir, 'index.esm.js'))).toBe(true)

		// A stale cache marker must not hide a missing package-root entry.
		fs.rmSync(path.join(targetPackageDir, 'index.cjs.js'))
		await stageWorkspacePlugin({
			organizationId: 'org-1',
			pluginName: '@xpert-ai/plugin-lark',
			expectedPackageName: '@xpert-ai/plugin-lark',
			workspacePath: workspaceRoot,
			rootDir: pluginRoot
		})
		expect(fs.existsSync(path.join(targetPackageDir, 'index.cjs.js'))).toBe(true)
		expect(require(targetPackageDir)).toEqual({ compiled: true })
	})

	it('fails staging when Nx output does not provide the declared package entry', async () => {
		const monorepoRoot = path.join(tempRoot, 'monorepo')
		const pluginsRoot = path.join(monorepoRoot, 'packages', 'plugins')
		workspaceRoot = path.join(pluginsRoot, 'plugin-lark')

		fs.mkdirSync(path.join(workspaceRoot, 'src'), { recursive: true })
		process.env.PLUGIN_WORKSPACE_ROOTS = fs.realpathSync(pluginsRoot)
		fs.writeFileSync(path.join(monorepoRoot, 'nx.json'), '{}\n')
		fs.writeFileSync(path.join(monorepoRoot, 'package.json'), JSON.stringify({ name: 'xpert-test' }, null, 2))
		fs.writeFileSync(path.join(workspaceRoot, 'package.json'), JSON.stringify(createStrictPackageJson(), null, 2))
		fs.writeFileSync(path.join(workspaceRoot, 'src', 'index.ts'), 'export default {}\n')
		fs.writeFileSync(
			path.join(workspaceRoot, 'project.json'),
			JSON.stringify(
				{
					name: 'plugin-lark',
					targets: { build: { options: { outputPath: 'dist/packages/plugins/plugin-lark' } } }
				},
				null,
				2
			)
		)
		const monorepoDist = path.join(monorepoRoot, 'dist', 'packages', 'plugins', 'plugin-lark')
		fs.mkdirSync(monorepoDist, { recursive: true })
		fs.writeFileSync(path.join(monorepoDist, 'index.esm.js'), 'export default {}\n')
		fs.writeFileSync(path.join(monorepoDist, 'index.d.ts'), 'export default unknown\n')
		fs.writeFileSync(path.join(monorepoDist, 'package.json'), JSON.stringify(createStrictPackageJson(), null, 2))

		await expect(
			stageWorkspacePlugin({
				organizationId: 'org-1',
				pluginName: '@xpert-ai/plugin-lark',
				expectedPackageName: '@xpert-ai/plugin-lark',
				workspacePath: workspaceRoot,
				rootDir: pluginRoot
			})
		).rejects.toThrow(/missing its declared artifact '.\/index.cjs.js'/)
	})

	it('rejects staging when the Nx workspace output has not been built', async () => {
		fs.rmSync(path.join(tempRoot, 'workspace', 'dist'), { recursive: true, force: true })
		fs.mkdirSync(path.join(workspaceRoot, 'src'), { recursive: true })
		fs.writeFileSync(path.join(workspaceRoot, 'src', 'index.ts'), 'export default {}\n')
		fs.writeFileSync(
			path.join(workspaceRoot, 'project.json'),
			JSON.stringify({
				name: 'plugin-lark',
				targets: {
					build: {
						options: {
							outputPath: 'dist/plugin-lark'
						}
					}
				}
			})
		)

		await expect(
			stageWorkspacePlugin({
				organizationId: 'org-1',
				pluginName: '@xpert-ai/plugin-lark',
				expectedPackageName: '@xpert-ai/plugin-lark',
				workspacePath: workspaceRoot,
				rootDir: pluginRoot
			})
		).rejects.toThrow(/has no built package output/)
	})

	it('does not block the event loop while installing uploaded package runtime dependencies', async () => {
		const fakeBin = path.join(tempRoot, 'fake-bin')
		const fakeNpm = path.join(fakeBin, 'npm')
		const originalPath = process.env.PATH
		fs.mkdirSync(fakeBin, { recursive: true })
		fs.writeFileSync(fakeNpm, '#!/usr/bin/env node\nsetTimeout(() => process.exit(0), 100)\n')
		fs.chmodSync(fakeNpm, 0o755)
		fs.writeFileSync(
			path.join(workspaceRoot, 'package.json'),
			JSON.stringify(
				createStrictPackageJson('@xpert-ai/plugin-lark', {
					dependencies: { 'xpert-delayed-runtime-dependency': '1.0.0' }
				}),
				null,
				2
			)
		)
		process.env.PATH = `${fakeBin}${path.delimiter}${originalPath ?? ''}`

		try {
			let stagingResolved = false
			const staging = stagePackageDirectoryPlugin({
				organizationId: 'org-1',
				pluginName: '@xpert-ai/plugin-lark',
				expectedPackageName: '@xpert-ai/plugin-lark',
				packageDir: workspaceRoot,
				rootDir: pluginRoot
			}).then((pluginDir) => {
				stagingResolved = true
				return pluginDir
			})

			await new Promise<void>((resolve) => setImmediate(resolve))
			expect(stagingResolved).toBe(false)
			await expect(staging).resolves.toContain(pluginRoot)
		} finally {
			if (originalPath == null) {
				delete process.env.PATH
			} else {
				process.env.PATH = originalPath
			}
		}
	})

	it('rejects Nx build output paths outside the workspace root', async () => {
		fs.rmSync(path.join(tempRoot, 'workspace', 'dist'), { recursive: true, force: true })
		fs.mkdirSync(path.join(workspaceRoot, 'src'), { recursive: true })
		fs.writeFileSync(path.join(workspaceRoot, 'src', 'index.ts'), 'export default {}\n')
		fs.writeFileSync(
			path.join(workspaceRoot, 'project.json'),
			JSON.stringify({
				name: 'plugin-lark',
				targets: {
					build: {
						options: {
							outputPath: '../outside-dist/plugin-lark'
						}
					}
				}
			})
		)

		await expect(
			stageWorkspacePlugin({
				organizationId: 'org-1',
				pluginName: '@xpert-ai/plugin-lark',
				expectedPackageName: '@xpert-ai/plugin-lark',
				workspacePath: workspaceRoot,
				rootDir: pluginRoot
			})
		).rejects.toThrow(/resolves outside workspace root/)
	})

	it('keeps staged code plugins loadable when they declare runtime dependencies', async () => {
		const runtimeDependencyRoot = path.join(tempRoot, 'workspace', 'runtime-dependency')
		fs.mkdirSync(runtimeDependencyRoot, { recursive: true })
		fs.writeFileSync(
			path.join(runtimeDependencyRoot, 'package.json'),
			JSON.stringify(
				{
					name: 'xpert-runtime-dependency',
					version: '1.0.0',
					main: './index.js'
				},
				null,
				2
			)
		)
		fs.writeFileSync(
			path.join(runtimeDependencyRoot, 'index.js'),
			"module.exports = { runtimeDependencyName: 'xpert-runtime-dependency' }\n"
		)
		fs.writeFileSync(
			path.join(workspaceRoot, 'package.json'),
			JSON.stringify(
				createStrictPackageJson('@xpert-ai/plugin-lark', {
					dependencies: {
						'xpert-runtime-dependency': `file:${runtimeDependencyRoot}`
					},
					devDependencies: {
						'xpert-dev-only': `file:${path.join(tempRoot, 'missing-dev-only')}`
					},
					peerDependencies: {
						'xpert-peer-only': '*'
					}
				}),
				null,
				2
			)
		)
		const compiledPackageRoot = path.join(tempRoot, 'workspace', 'dist', 'plugin-lark')
		fs.writeFileSync(
			path.join(compiledPackageRoot, 'package.json'),
			JSON.stringify(
				createStrictPackageJson('@xpert-ai/plugin-lark', {
					dependencies: { 'xpert-runtime-dependency': `file:${runtimeDependencyRoot}` },
					devDependencies: { 'xpert-dev-only': `file:${path.join(tempRoot, 'missing-dev-only')}` },
					peerDependencies: { 'xpert-peer-only': '*' }
				}),
				null,
				2
			)
		)
		fs.writeFileSync(
			path.join(compiledPackageRoot, 'index.cjs.js'),
			["const dependency = require('xpert-runtime-dependency')", 'module.exports = dependency'].join('\n')
		)
		fs.writeFileSync(path.join(compiledPackageRoot, 'index.esm.js'), 'export default {}\n')
		fs.writeFileSync(path.join(compiledPackageRoot, 'index.d.ts'), 'export default unknown\n')

		const pluginDir = await stageWorkspacePlugin({
			organizationId: 'org-1',
			pluginName: '@xpert-ai/plugin-lark',
			expectedPackageName: '@xpert-ai/plugin-lark',
			workspacePath: workspaceRoot,
			rootDir: pluginRoot
		})
		const stagedEntry = path.join(pluginDir, 'node_modules', '@xpert-ai', 'plugin-lark', 'index.cjs.js')
		const stagedNodeModules = path.join(pluginDir, 'node_modules', '@xpert-ai', 'plugin-lark', 'node_modules')
		const stagedPackageJson = JSON.parse(
			fs.readFileSync(path.join(pluginDir, 'node_modules', '@xpert-ai', 'plugin-lark', 'package.json'), 'utf8')
		)

		expect(require(stagedEntry)).toEqual({
			runtimeDependencyName: 'xpert-runtime-dependency'
		})
		expect(fs.existsSync(path.join(stagedNodeModules, 'xpert-runtime-dependency'))).toBe(true)
		expect(fs.existsSync(path.join(stagedNodeModules, 'xpert-dev-only'))).toBe(false)
		expect(fs.existsSync(path.join(stagedNodeModules, 'xpert-peer-only'))).toBe(false)
		expect(stagedPackageJson.devDependencies).toEqual({
			'xpert-dev-only': `file:${path.join(tempRoot, 'missing-dev-only')}`
		})
		expect(stagedPackageJson.peerDependencies).toEqual({
			'xpert-peer-only': '*'
		})

		const dependencyCacheSentinel = path.join(stagedNodeModules, 'cache-sentinel')
		fs.writeFileSync(dependencyCacheSentinel, 'preserve while dependencies are unchanged\n')
		fs.writeFileSync(
			path.join(compiledPackageRoot, 'index.cjs.js'),
			[
				"const dependency = require('xpert-runtime-dependency')",
				'module.exports = { ...dependency, changed: true }'
			].join('\n')
		)

		await stageWorkspacePlugin({
			organizationId: 'org-1',
			pluginName: '@xpert-ai/plugin-lark',
			expectedPackageName: '@xpert-ai/plugin-lark',
			workspacePath: workspaceRoot,
			rootDir: pluginRoot
		})

		expect(fs.existsSync(dependencyCacheSentinel)).toBe(true)

		fs.writeFileSync(
			path.join(runtimeDependencyRoot, 'index.js'),
			"module.exports = { runtimeDependencyName: 'xpert-runtime-dependency-v2' }\n"
		)
		await stageWorkspacePlugin({
			organizationId: 'org-1',
			pluginName: '@xpert-ai/plugin-lark',
			expectedPackageName: '@xpert-ai/plugin-lark',
			workspacePath: workspaceRoot,
			rootDir: pluginRoot
		})

		expect(fs.existsSync(dependencyCacheSentinel)).toBe(false)
		expect(fs.readFileSync(path.join(stagedNodeModules, 'xpert-runtime-dependency', 'index.js'), 'utf8')).toContain(
			'xpert-runtime-dependency-v2'
		)
	})

	it('keeps only the latest spec for each package in an organization manifest', async () => {
		await writeOrganizationManifest(
			'org-1',
			['@xpert-ai/plugin-markitdown', '@xpert-ai/plugin-other@1.0.0', '@xpert-ai/plugin-markitdown@0.0.5'],
			{ rootDir: pluginRoot }
		)

		expect(readOrganizationManifest('org-1', { rootDir: pluginRoot })).toEqual([
			'@xpert-ai/plugin-other@1.0.0',
			'@xpert-ai/plugin-markitdown@0.0.5'
		])
	})

	it('replaces stale manifest specs when an installed plugin is reused', async () => {
		const pluginSpec = '@xpert-ai/plugin-markitdown@0.0.5'
		const installedPackageDir = path.join(
			pluginRoot,
			'org-1',
			pluginSpec,
			'node_modules',
			'@xpert-ai',
			'plugin-markitdown'
		)
		fs.mkdirSync(installedPackageDir, { recursive: true })
		fs.writeFileSync(
			path.join(installedPackageDir, 'package.json'),
			JSON.stringify({ name: '@xpert-ai/plugin-markitdown', version: '0.0.5' })
		)
		fs.writeFileSync(path.join(installedPackageDir, 'index.js'), 'module.exports = {}')
		fs.writeFileSync(
			path.join(pluginRoot, 'org-1', pluginSpec, '.xpert-registry-install.json'),
			JSON.stringify({
				schemaVersion: 1,
				spec: pluginSpec,
				name: '@xpert-ai/plugin-markitdown',
				version: '0.0.5'
			})
		)
		await writeOrganizationManifest('org-1', ['@xpert-ai/plugin-markitdown'], { rootDir: pluginRoot })

		await installOrganizationPlugins('org-1', [pluginSpec], { rootDir: pluginRoot })

		expect(readOrganizationManifest('org-1', { rootDir: pluginRoot })).toEqual([pluginSpec])
	})

	it('rejects workspace paths outside allowed roots', async () => {
		process.env.PLUGIN_WORKSPACE_ROOTS = path.join(tempRoot, 'allowed')

		await expect(
			stageWorkspacePlugin({
				organizationId: 'org-1',
				pluginName: '@xpert-ai/plugin-lark',
				expectedPackageName: '@xpert-ai/plugin-lark',
				workspacePath: workspaceRoot,
				rootDir: pluginRoot
			})
		).rejects.toThrow(/outside allowed roots/)
	})

	it('rejects workspace package name mismatches', async () => {
		fs.writeFileSync(
			path.join(workspaceRoot, 'package.json'),
			JSON.stringify({ name: '@xpert-ai/plugin-other', version: '0.0.1' }, null, 2)
		)

		await expect(
			stageWorkspacePlugin({
				organizationId: 'org-1',
				pluginName: '@xpert-ai/plugin-lark',
				expectedPackageName: '@xpert-ai/plugin-lark',
				workspacePath: workspaceRoot,
				rootDir: pluginRoot
			})
		).rejects.toThrow(/workspace package name mismatch/)
	})

	it('rejects source-only staging without a built package output', async () => {
		fs.rmSync(path.join(tempRoot, 'workspace', 'dist', 'plugin-lark'), { recursive: true, force: true })

		await expect(
			stageWorkspacePlugin({
				organizationId: 'org-1',
				pluginName: '@xpert-ai/plugin-lark',
				expectedPackageName: '@xpert-ai/plugin-lark',
				workspacePath: workspaceRoot,
				rootDir: pluginRoot
			})
		).rejects.toThrow(/has no built package output/)
	})

	it('includes plugin details when workspacePath is not loadable', async () => {
		fs.rmSync(path.join(tempRoot, 'workspace', 'dist', 'plugin-lark'), { recursive: true, force: true })

		await expect(
			stageWorkspacePlugin({
				organizationId: 'org-1',
				pluginName: '@xpert-ai/plugin-lark',
				expectedPackageName: '@xpert-ai/plugin-lark',
				workspacePath: workspaceRoot,
				rootDir: pluginRoot
			})
		).rejects.toThrow(/has no built package output/)
	})
})

/**
 * Invariants:
 * - Workspace plugins are restaged only when their copied inputs change.
 * - Runtime dependencies are reused only while their install fingerprint matches.
 * - Cache state is published only after copying and dependency installation succeed.
 * - Every staging entry point uses the shared-volume lock and publishes by a same-filesystem directory swap.
 */
import { getConfig } from '@xpert-ai/server-config'
import { execFile as execFileCallback } from 'node:child_process'
import { createHash, randomUUID, type Hash } from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { promisify } from 'node:util'
import chalk from 'chalk'
import { withPluginStoreLock } from './installation/plugin-store-lock'
import { installRegistryArtifact } from './installation/registry-artifact'
import { updatePluginManifest } from './installation/plugin-manifest'
import { PluginPackageNormalizer } from './plugin-package-contract'
import { normalizePluginName } from './types'
import { getPluginScopeLogLabel, resolvePluginScope, safePluginScopePathSegment } from './plugin-scope'

const execFile = promisify(execFileCallback)

export interface OrganizationPluginStoreOptions {
	/** Base directory to keep organization plugin workspaces, defaults to `<repo>/data/plugins` */
	rootDir?: string
	/** Manifest filename, defaults to `plugins.json` under each organization folder */
	manifestName?: string
	/** Tenant that owns tenant-global plugin installs. */
	tenantId?: string | null
	/** Default tenant id. Its global plugins keep using the legacy `global` directory. */
	defaultTenantId?: string | null
	/** Internal runtime scope key used for tenant-global isolation. */
	scopeKey?: string | null
}

export interface InstallOrganizationPluginsOptions extends OrganizationPluginStoreOptions {
	runtimeName?: string
	/** Immutable runtime directories are selected by the committed database row, never legacy discovery. */
	publishManifest?: boolean
	/** npm registry override when installing plugins */
	registry?: string
	/** Whether to pass --legacy-peer-deps, default true to match existing behaviour */
	legacyPeerDeps?: boolean
}

export interface StageWorkspacePluginOptions extends OrganizationPluginStoreOptions {
	organizationId: string
	pluginName: string
	expectedPackageName: string
	workspacePath: string
}

export interface StagePackageDirectoryPluginOptions extends OrganizationPluginStoreOptions {
	organizationId: string
	pluginName: string
	expectedPackageName: string
	packageDir: string
}

type WorkspacePluginPackageJson = {
	name?: string
	version?: string
	type?: string
	main?: string
	module?: string
	types?: string
	exports?: unknown
	bin?: unknown
	dependencies?: Record<string, string>
	optionalDependencies?: Record<string, string>
	overrides?: unknown
	engines?: unknown
	os?: string[]
	cpu?: string[]
}

type WorkspacePluginProjectJson = {
	targets?: Record<string, { options?: { outputPath?: string } }>
}

type WorkspaceBuildOutput = {
	distPath: string
	relativeDistPath: string
}

type WorkspaceStageState = {
	schemaVersion: number
	packageName: string
	workspacePath: string
	/** All trees copied into the staged plugin, excluding ignored development directories. */
	sourceFingerprint: string
	/** The runtime-only package manifest plus local file dependency contents and host runtime. */
	runtimeDependenciesFingerprint: string
	relativeDistPath: string
}

export const DEFAULT_ORG_PLUGIN_ROOT =
	getConfig().assetOptions.pluginPath ?? path.join(getConfig().assetOptions.serverRoot, 'plugins')
export const DEFAULT_ORG_MANIFEST = 'plugins.json'
const WORKSPACE_STAGE_STATE_SCHEMA_VERSION = 2 as const
const WORKSPACE_STAGE_STATE_FILE = '.xpert-workspace-stage.json'
const STAGING_IGNORED_NAMES = new Set(['node_modules', '.git', '.DS_Store'])
function ensureDir(dir: string) {
	if (!fs.existsSync(dir)) {
		fs.mkdirSync(dir, { recursive: true })
	}
}

function hasRuntimeDependencies(packageJson: WorkspacePluginPackageJson) {
	return (
		Object.keys(packageJson.dependencies ?? {}).length > 0 ||
		Object.keys(packageJson.optionalDependencies ?? {}).length > 0
	)
}

function createRuntimeInstallPackageJson(packageJson: WorkspacePluginPackageJson): WorkspacePluginPackageJson {
	const runtimePackageJson: WorkspacePluginPackageJson = {}

	if (packageJson.name) {
		runtimePackageJson.name = packageJson.name
	}
	if (packageJson.version) {
		runtimePackageJson.version = packageJson.version
	}
	if (packageJson.type) {
		runtimePackageJson.type = packageJson.type
	}
	if (packageJson.main) {
		runtimePackageJson.main = packageJson.main
	}
	if (packageJson.module) {
		runtimePackageJson.module = packageJson.module
	}
	if (packageJson.exports) {
		runtimePackageJson.exports = packageJson.exports
	}
	if (packageJson.bin) {
		runtimePackageJson.bin = packageJson.bin
	}
	if (packageJson.dependencies && Object.keys(packageJson.dependencies).length) {
		runtimePackageJson.dependencies = packageJson.dependencies
	}
	if (packageJson.optionalDependencies && Object.keys(packageJson.optionalDependencies).length) {
		runtimePackageJson.optionalDependencies = packageJson.optionalDependencies
	}
	if (packageJson.overrides) {
		runtimePackageJson.overrides = packageJson.overrides
	}
	if (packageJson.engines) {
		runtimePackageJson.engines = packageJson.engines
	}
	if (packageJson.os) {
		runtimePackageJson.os = packageJson.os
	}
	if (packageJson.cpu) {
		runtimePackageJson.cpu = packageJson.cpu
	}

	return runtimePackageJson
}

function readExecFailureOutput(value: unknown) {
	if (typeof value === 'string') {
		return value.trim()
	}
	if (Buffer.isBuffer(value)) {
		return value.toString('utf8').trim()
	}
	return ''
}

async function installStagedWorkspaceRuntimeDependencies(
	targetPackageDir: string,
	packageJson: WorkspacePluginPackageJson
): Promise<void> {
	if (!hasRuntimeDependencies(packageJson)) {
		return
	}

	const startedAt = Date.now()
	const packageName = packageJson.name ?? targetPackageDir
	const packageJsonPath = path.join(targetPackageDir, 'package.json')
	const originalPackageJson = fs.readFileSync(packageJsonPath, 'utf8')
	const runtimePackageJson = createRuntimeInstallPackageJson(packageJson)

	console.log(chalk.gray(`Installing staged runtime dependencies for ${packageName}...`))
	try {
		fs.writeFileSync(packageJsonPath, JSON.stringify(runtimePackageJson, null, 2))
		// Startup staging is not an update workflow: avoid audit/funding network work while
		// allowing npm to validate cached registry metadata before dependency resolution.
		await execFile(
			'npm',
			[
				'install',
				'--omit=dev',
				'--omit=peer',
				'--ignore-scripts',
				'--no-save',
				'--legacy-peer-deps',
				'--no-audit',
				'--no-fund'
			],
			{
				cwd: targetPackageDir,
				env: {
					...process.env,
					npm_config_package_lock: 'false',
					npm_config_lockfile: 'false',
					npm_config_audit: 'false',
					npm_config_fund: 'false'
				}
			}
		)
		console.log(
			chalk.gray(`Installed staged runtime dependencies for ${packageName} in ${Date.now() - startedAt}ms.`)
		)
	} catch (error) {
		const details =
			readExecFailureOutput((error as { stderr?: unknown })?.stderr) ||
			readExecFailureOutput((error as { stdout?: unknown })?.stdout)
		throw new Error(
			details
				? `Failed to install runtime dependencies for staged workspace plugin at ${targetPackageDir}: ${details}`
				: `Failed to install runtime dependencies for staged workspace plugin at ${targetPackageDir}`
		)
	} finally {
		fs.writeFileSync(packageJsonPath, originalPackageJson)
	}
}

function isWithinRoot(targetPath: string, rootPath: string): boolean {
	const relative = path.relative(rootPath, targetPath)
	return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

function resolveAllowedWorkspaceRoots(): string[] {
	const configuredRoots = process.env.PLUGIN_WORKSPACE_ROOTS?.split(/[;,]/)
		.map((item) => item.trim())
		.filter(Boolean)
		.map((item) => path.resolve(item))
		.filter((item) => fs.existsSync(item))
		.map((item) => fs.realpathSync.native(item))

	if (configuredRoots?.length) {
		return configuredRoots
	}

	return [path.resolve(process.cwd()), path.resolve(process.cwd(), '..')]
		.filter((item, index, items) => items.indexOf(item) === index)
		.filter((item) => fs.existsSync(item))
		.map((item) => fs.realpathSync.native(item))
}

function assertWorkspacePathAllowed(workspacePath: string) {
	const roots = resolveAllowedWorkspaceRoots()
	if (!roots.some((root) => isWithinRoot(workspacePath, root))) {
		throw new Error(`workspacePath '${workspacePath}' is outside allowed roots: ${roots.join(', ')}`)
	}
}

function readJsonFile<T>(filePath: string): T | null {
	if (!fs.existsSync(filePath)) {
		return null
	}

	try {
		return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T
	} catch {
		return null
	}
}

function isWorkspaceStageState(value: unknown): value is WorkspaceStageState {
	return (
		typeof value === 'object' &&
		value !== null &&
		'schemaVersion' in value &&
		value.schemaVersion === WORKSPACE_STAGE_STATE_SCHEMA_VERSION &&
		'packageName' in value &&
		typeof value.packageName === 'string' &&
		'workspacePath' in value &&
		typeof value.workspacePath === 'string' &&
		'sourceFingerprint' in value &&
		typeof value.sourceFingerprint === 'string' &&
		'runtimeDependenciesFingerprint' in value &&
		typeof value.runtimeDependenciesFingerprint === 'string' &&
		'relativeDistPath' in value &&
		typeof value.relativeDistPath === 'string'
	)
}

function readWorkspaceStageState(statePath: string): WorkspaceStageState | null {
	const value = readJsonFile<unknown>(statePath)
	return isWorkspaceStageState(value) ? value : null
}

export function readWorkspacePluginRuntimeRevision(pluginDir: string): string | undefined {
	const state = readWorkspaceStageState(path.join(pluginDir, WORKSPACE_STAGE_STATE_FILE))
	return state ? `workspace:${state.sourceFingerprint}` : undefined
}

function writeWorkspaceStageState(statePath: string, state: WorkspaceStageState) {
	const temporaryPath = `${statePath}.${process.pid}.${Date.now()}.tmp`
	try {
		fs.writeFileSync(temporaryPath, JSON.stringify(state, null, 2))
		fs.renameSync(temporaryPath, statePath)
	} finally {
		fs.rmSync(temporaryPath, { force: true })
	}
}

function appendFileToFingerprint(hash: Hash, filePath: string) {
	const file = fs.openSync(filePath, 'r')
	const buffer = Buffer.allocUnsafe(64 * 1024)
	try {
		let bytesRead = 0
		do {
			bytesRead = fs.readSync(file, buffer, 0, buffer.length, null)
			if (bytesRead > 0) {
				hash.update(buffer.subarray(0, bytesRead))
			}
		} while (bytesRead > 0)
	} finally {
		fs.closeSync(file)
	}
}

function appendPathToFingerprint(hash: Hash, inputPath: string, label: string, activeDirectories = new Set<string>()) {
	const stats = fs.statSync(inputPath)
	hash.update(`${label}\0${stats.mode & 0o777}\0${stats.size}\0`)

	if (stats.isFile()) {
		appendFileToFingerprint(hash, inputPath)
		return
	}

	if (!stats.isDirectory()) {
		return
	}

	// Staging dereferences symlinks, so the fingerprint must follow them too. Track
	// only the active recursion chain to stop cycles without collapsing valid repeats.
	const realPath = fs.realpathSync.native(inputPath)
	if (activeDirectories.has(realPath)) {
		hash.update('directory-cycle\0')
		return
	}

	activeDirectories.add(realPath)
	try {
		const entries = fs
			.readdirSync(inputPath, { withFileTypes: true })
			.filter((entry) => !STAGING_IGNORED_NAMES.has(entry.name))
			.sort((left, right) => left.name.localeCompare(right.name))
		for (const entry of entries) {
			appendPathToFingerprint(hash, path.join(inputPath, entry.name), `${label}/${entry.name}`, activeDirectories)
		}
	} finally {
		activeDirectories.delete(realPath)
	}
}

function computeWorkspaceSourceFingerprint(workspacePath: string, workspaceDist: WorkspaceBuildOutput | null) {
	const hash = createHash('sha256')
	hash.update(`workspace-stage-v${WORKSPACE_STAGE_STATE_SCHEMA_VERSION}\0${workspacePath}\0`)
	// Keep this traversal aligned with fs.cpSync below: workspace source and an
	// optional Nx output tree are the complete set of copied staging inputs.
	appendPathToFingerprint(hash, workspacePath, 'workspace')
	if (workspaceDist) {
		hash.update(`workspace-dist\0${workspaceDist.relativeDistPath}\0`)
		appendPathToFingerprint(hash, workspaceDist.distPath, 'workspace-dist')
	}
	return hash.digest('hex')
}

function getRuntimeDependencyEntries(packageJson: WorkspacePluginPackageJson) {
	return [
		...Object.entries(packageJson.dependencies ?? {}),
		...Object.entries(packageJson.optionalDependencies ?? {})
	].sort(([left], [right]) => left.localeCompare(right))
}

function computeRuntimeDependenciesFingerprint(workspacePath: string, packageJson: WorkspacePluginPackageJson) {
	const hash = createHash('sha256')
	hash.update(
		JSON.stringify({
			runtimePackage: createRuntimeInstallPackageJson(packageJson),
			platform: process.platform,
			architecture: process.arch,
			node: process.versions.node
		})
	)

	// Registry dependencies are identified by their manifest specs. A file: spec can
	// keep the same path while its package changes, so include that tree's contents.
	for (const [dependencyName, dependencySpec] of getRuntimeDependencyEntries(packageJson)) {
		if (!dependencySpec.startsWith('file:')) {
			continue
		}

		const dependencyPath = path.resolve(workspacePath, dependencySpec.slice('file:'.length))
		hash.update(`file-dependency\0${dependencyName}\0${dependencyPath}\0`)
		if (fs.existsSync(dependencyPath)) {
			appendPathToFingerprint(hash, dependencyPath, `file-dependency/${dependencyName}`)
		} else {
			hash.update('missing\0')
		}
	}

	return hash.digest('hex')
}

function isWorkspaceStageCacheHit(
	state: WorkspaceStageState | null,
	expectedState: WorkspaceStageState,
	targetPackageDir: string,
	hasDependencies: boolean
) {
	// Do not trust state alone: an operator or failed cleanup may have removed the
	// staged entry or runtime dependencies after the state was written.
	return (
		state?.packageName === expectedState.packageName &&
		state.workspacePath === expectedState.workspacePath &&
		state.sourceFingerprint === expectedState.sourceFingerprint &&
		state.runtimeDependenciesFingerprint === expectedState.runtimeDependenciesFingerprint &&
		state.relativeDistPath === expectedState.relativeDistPath &&
		(() => {
			const packageJson = readJsonFile<WorkspacePluginPackageJson>(path.join(targetPackageDir, 'package.json'))
			if (!packageJson) return false
			try {
				PluginPackageNormalizer.assertFiles(targetPackageDir, packageJson, targetPackageDir)
				return true
			} catch {
				return false
			}
		})() &&
		(!hasDependencies || fs.existsSync(path.join(targetPackageDir, 'node_modules')))
	)
}

function findNxWorkspaceRoot(startPath: string) {
	let current = path.resolve(startPath)
	while (true) {
		if (fs.existsSync(path.join(current, 'nx.json')) && fs.existsSync(path.join(current, 'package.json'))) {
			return current
		}

		const parent = path.dirname(current)
		if (parent === current) {
			return null
		}
		current = parent
	}
}

function findWorkspaceBuildInfo(workspacePath: string) {
	for (const allowedRoot of resolveAllowedWorkspaceRoots()) {
		if (!isWithinRoot(workspacePath, allowedRoot)) {
			continue
		}

		// PLUGIN_WORKSPACE_ROOTS is an allow-list for source paths, not a build root.
		// It may point inside an Nx workspace, such as `packages/plugins`, while Nx
		// outputPath remains relative to the workspace root. Resolve that root only
		// for locating an already-built dist; staging never triggers a build.
		const nxRoot = findNxWorkspaceRoot(workspacePath)
		const root =
			nxRoot && (isWithinRoot(allowedRoot, nxRoot) || isWithinRoot(nxRoot, allowedRoot)) ? nxRoot : allowedRoot
		const relativeWorkspacePath = path.relative(root, workspacePath)
		const projectJson = readJsonFile<WorkspacePluginProjectJson>(path.join(workspacePath, 'project.json'))
		const outputPath = projectJson?.targets?.build?.options?.outputPath
		const distPath = outputPath ? path.resolve(root, outputPath) : path.join(root, 'dist', relativeWorkspacePath)
		if (!isWithinRoot(distPath, root)) {
			throw new Error(`Plugin build outputPath '${outputPath}' resolves outside workspace root '${root}'`)
		}

		return {
			root,
			distPath,
			relativeDistPath: path.relative(root, distPath)
		}
	}

	return null
}

function resolveWorkspaceBuildOutput(workspacePath: string) {
	const buildInfo = findWorkspaceBuildInfo(workspacePath)
	if (!buildInfo) {
		return null
	}

	if (fs.existsSync(buildInfo.distPath) && fs.statSync(buildInfo.distPath).isDirectory()) {
		return {
			distPath: buildInfo.distPath,
			relativeDistPath: buildInfo.relativeDistPath
		}
	}

	return null
}

function createPluginStageDirectory(pluginDir: string) {
	ensureDir(path.dirname(pluginDir))
	return fs.mkdtempSync(`${pluginDir}.staging-`)
}

/**
 * Publish a completely prepared plugin directory with same-filesystem renames.
 * The store lock serializes writers and the rollback keeps the last good runtime
 * when the second rename cannot complete.
 */
function atomicallyReplacePluginDirectory(stagingDir: string, pluginDir: string) {
	const previousDir = `${pluginDir}.previous-${randomUUID()}`
	const hadPrevious = fs.existsSync(pluginDir)
	let published = false
	try {
		if (hadPrevious) fs.renameSync(pluginDir, previousDir)
		fs.renameSync(stagingDir, pluginDir)
		published = true
	} catch (error) {
		if (hadPrevious && !fs.existsSync(pluginDir) && fs.existsSync(previousDir)) {
			fs.renameSync(previousDir, pluginDir)
		}
		throw error
	} finally {
		if (published && fs.existsSync(previousDir)) {
			fs.rmSync(previousDir, { recursive: true, force: true })
		}
	}
}

function extractPluginVersion(pluginName: string) {
	const atIndex = pluginName.lastIndexOf('@')
	if (atIndex > 0) {
		return pluginName.slice(atIndex + 1)
	}
	return ''
}

function getPluginDirName(pluginName: string) {
	const normalized = normalizePluginName(pluginName)
	const version = extractPluginVersion(pluginName)
	return version ? `${normalized}@${version}` : normalized
}

export function getOrganizationPluginRoot(organizationId: string, opts?: OrganizationPluginStoreOptions) {
	const rootDir =
		opts?.rootDir ??
		getConfig().assetOptions.pluginPath ??
		path.join(getConfig().assetOptions.serverRoot, 'plugins')
	const scope = resolvePluginScope({
		tenantId: opts?.tenantId,
		organizationId,
		defaultTenantId: opts?.defaultTenantId,
		scopeKey: opts?.scopeKey
	})

	if (scope.isTenantGlobal && scope.tenantId) {
		return path.join(rootDir, 'tenants', safePluginScopePathSegment(scope.tenantId), scope.organizationId)
	}

	if (scope.isSystem) {
		return path.join(rootDir, safePluginScopePathSegment(scope.scopeKey))
	}

	return path.join(rootDir, scope.organizationId)
}

export function getOrganizationManifestPath(organizationId: string, opts?: OrganizationPluginStoreOptions) {
	const root = getOrganizationPluginRoot(organizationId, opts)
	return path.join(root, opts?.manifestName ?? DEFAULT_ORG_MANIFEST)
}

/**
 * Get the filesystem path for a given plugin under the organization's plugin workspace.
 *
 * Normalize plugin spec to a filesystem-friendly folder name (drops version suffix).
 */
export function getOrganizationPluginPath(
	organizationId: string,
	pluginName: string,
	opts?: OrganizationPluginStoreOptions
) {
	const dirName = getPluginDirName(pluginName)
	return path.join(getOrganizationPluginRoot(organizationId, opts), dirName)
}

export function readOrganizationManifest(organizationId: string, opts?: OrganizationPluginStoreOptions): string[] {
	const manifestPath = getOrganizationManifestPath(organizationId, opts)
	if (!fs.existsSync(manifestPath)) {
		return []
	}
	try {
		const manifest: unknown = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
		return Array.isArray(manifest) ? manifest.filter((plugin): plugin is string => typeof plugin === 'string') : []
	} catch (err) {
		console.warn(`Failed to parse plugin manifest for org ${organizationId} at ${manifestPath}:`, err)
		return []
	}
}

export async function writeOrganizationManifest(
	organizationId: string,
	plugins: string[],
	opts: OrganizationPluginStoreOptions = {}
) {
	await withOrganizationPluginStoreLock(opts, async (lease) => {
		await fs.promises.mkdir(getOrganizationPluginRoot(organizationId, opts), { recursive: true })
		await updatePluginManifest(getOrganizationManifestPath(organizationId, opts), () => plugins, lease)
	})
}

/** Stage a workspace plugin after normalizing its manifest and compiled package output. */
async function stageWorkspacePluginUnderLock(opts: StageWorkspacePluginOptions): Promise<string> {
	const startedAt = Date.now()
	if (!opts.workspacePath) {
		throw new Error('workspacePath is required')
	}

	if (!path.isAbsolute(opts.workspacePath)) {
		throw new Error('workspacePath must be an absolute path')
	}

	if (!fs.existsSync(opts.workspacePath) || !fs.statSync(opts.workspacePath).isDirectory()) {
		throw new Error(`workspacePath does not exist or is not a directory: ${opts.workspacePath}`)
	}

	const workspacePath = fs.realpathSync.native(opts.workspacePath)
	assertWorkspacePathAllowed(workspacePath)

	const pkgJsonPath = path.join(workspacePath, 'package.json')
	if (!fs.existsSync(pkgJsonPath)) {
		throw new Error(`package.json not found in workspacePath: ${workspacePath}`)
	}

	const packageJson = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')) as WorkspacePluginPackageJson
	if (!packageJson?.name) {
		throw new Error(`Invalid package.json in workspacePath: missing 'name'`)
	}

	const normalizedPackageName = normalizePluginName(opts.expectedPackageName)
	if (packageJson.name !== normalizedPackageName) {
		throw new Error(
			`workspace package name mismatch: expected '${normalizedPackageName}', got '${packageJson.name}'`
		)
	}
	PluginPackageNormalizer.assertManifest(packageJson, workspacePath)

	const pluginDir = getOrganizationPluginPath(opts.organizationId, opts.pluginName, opts)
	const targetPackageDir = path.join(pluginDir, 'node_modules', normalizedPackageName)
	const statePath = path.join(pluginDir, WORKSPACE_STAGE_STATE_FILE)
	const previousState = readWorkspaceStageState(statePath)
	const workspaceDist = resolveWorkspaceBuildOutput(workspacePath)
	if (!workspaceDist) {
		throw new Error(
			`Plugin "${opts.pluginName}" (expected package "${normalizedPackageName}") has no built package output. ` +
				`Run the plugin build and provide the configured Nx outputPath before staging.`
		)
	}
	const sourceFingerprint = computeWorkspaceSourceFingerprint(workspacePath, workspaceDist)
	const runtimeDependenciesFingerprint = computeRuntimeDependenciesFingerprint(workspacePath, packageJson)
	const expectedState: WorkspaceStageState = {
		schemaVersion: WORKSPACE_STAGE_STATE_SCHEMA_VERSION,
		packageName: normalizedPackageName,
		workspacePath,
		sourceFingerprint,
		runtimeDependenciesFingerprint,
		relativeDistPath: workspaceDist.relativeDistPath
	}
	const scopeLabel = getPluginScopeLogLabel({
		tenantId: opts.tenantId,
		organizationId: opts.organizationId,
		defaultTenantId: opts.defaultTenantId,
		scopeKey: opts.scopeKey
	})
	const runtimeDependenciesExist = fs.existsSync(path.join(targetPackageDir, 'node_modules'))
	const hasDependencies = hasRuntimeDependencies(packageJson)
	// Never reuse state from another logical package or workspace, even if two
	// dependency manifests happen to produce the same fingerprint.
	const stateMatchesWorkspace =
		previousState?.packageName === normalizedPackageName && previousState.workspacePath === workspacePath

	if (isWorkspaceStageCacheHit(previousState, expectedState, targetPackageDir, hasDependencies)) {
		console.log(
			chalk.gray(
				`Plugin ${normalizedPackageName} staging cache hit for scope ${scopeLabel} (${Date.now() - startedAt}ms).`
			)
		)
		return pluginDir
	}

	// Source and dependency fingerprints are separate so ordinary code/asset edits
	// can refresh the staged package without paying for another npm install.
	const reuseRuntimeDependencies =
		stateMatchesWorkspace &&
		hasDependencies &&
		runtimeDependenciesExist &&
		previousState?.runtimeDependenciesFingerprint === runtimeDependenciesFingerprint
	console.log(chalk.gray(`Staging code plugin ${normalizedPackageName} for scope ${scopeLabel}...`))
	const stagingDir = createPluginStageDirectory(pluginDir)
	const stagingTargetPackageDir = path.join(stagingDir, 'node_modules', normalizedPackageName)
	let dependencyAction = 'no runtime dependencies'
	try {
		ensureDir(path.dirname(stagingTargetPackageDir))
		fs.cpSync(workspacePath, stagingTargetPackageDir, {
			recursive: true,
			dereference: true,
			filter: (source) => {
				const base = path.basename(source)
				return !STAGING_IGNORED_NAMES.has(base)
			}
		})
		if (reuseRuntimeDependencies) {
			fs.cpSync(path.join(targetPackageDir, 'node_modules'), path.join(stagingTargetPackageDir, 'node_modules'), {
				recursive: true,
				dereference: true
			})
		}

		// Keep the root-relative output for diagnostics while making the compiled
		// package root the only runtime artifact consumed by the loader.
		const stagingDistPath = path.join(stagingDir, workspaceDist.relativeDistPath)
		ensureDir(path.dirname(stagingDistPath))
		fs.cpSync(workspaceDist.distPath, stagingDistPath, {
			recursive: true,
			dereference: true
		})
		fs.cpSync(workspaceDist.distPath, stagingTargetPackageDir, {
			recursive: true,
			dereference: true
		})
		const stagedPackageJson = readJsonFile<WorkspacePluginPackageJson>(
			path.join(stagingTargetPackageDir, 'package.json')
		)
		if (!stagedPackageJson) {
			throw new Error(`Compiled package output for '${normalizedPackageName}' is missing package.json.`)
		}
		PluginPackageNormalizer.assertFiles(stagingTargetPackageDir, stagedPackageJson, stagingTargetPackageDir)

		if (hasDependencies) {
			if (reuseRuntimeDependencies) {
				dependencyAction = 'runtime dependencies reused'
			} else {
				await installStagedWorkspaceRuntimeDependencies(stagingTargetPackageDir, packageJson)
				dependencyAction = 'runtime dependencies installed'
			}
		}

		// Publish the cache marker only after copying and dependency installation finish.
		// The directory swap is the only point at which readers can observe the new runtime.
		writeWorkspaceStageState(path.join(stagingDir, WORKSPACE_STAGE_STATE_FILE), expectedState)
		atomicallyReplacePluginDirectory(stagingDir, pluginDir)
	} catch (error) {
		fs.rmSync(stagingDir, { recursive: true, force: true })
		throw error
	}
	console.log(
		chalk.gray(
			`Staged code plugin ${normalizedPackageName} for scope ${scopeLabel} in ${Date.now() - startedAt}ms (${dependencyAction}).`
		)
	)

	return pluginDir
}

/** Stage an archive/package directory while preserving its original package manifest. */
async function stagePackageDirectoryPluginUnderLock(opts: StagePackageDirectoryPluginOptions): Promise<string> {
	if (!opts.packageDir) {
		throw new Error('packageDir is required')
	}

	if (!path.isAbsolute(opts.packageDir)) {
		throw new Error('packageDir must be an absolute path')
	}

	if (!fs.existsSync(opts.packageDir) || !fs.statSync(opts.packageDir).isDirectory()) {
		throw new Error(`packageDir does not exist or is not a directory: ${opts.packageDir}`)
	}

	const packageDir = fs.realpathSync.native(opts.packageDir)
	const pkgJsonPath = path.join(packageDir, 'package.json')
	if (!fs.existsSync(pkgJsonPath)) {
		throw new Error(`package.json not found in uploaded plugin package: ${packageDir}`)
	}

	const packageJson = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')) as WorkspacePluginPackageJson
	if (!packageJson?.name) {
		throw new Error(`Invalid package.json in uploaded plugin package: missing 'name'`)
	}

	const normalizedPackageName = normalizePluginName(opts.expectedPackageName)
	if (packageJson.name !== normalizedPackageName) {
		throw new Error(
			`uploaded package name mismatch: expected '${normalizedPackageName}', got '${packageJson.name}'`
		)
	}
	PluginPackageNormalizer.assertFiles(packageDir, packageJson, packageDir)

	const pluginDir = getOrganizationPluginPath(opts.organizationId, opts.pluginName, opts)
	const stagingDir = createPluginStageDirectory(pluginDir)
	const stagingTargetPackageDir = path.join(stagingDir, 'node_modules', normalizedPackageName)
	try {
		ensureDir(path.dirname(stagingTargetPackageDir))
		fs.cpSync(packageDir, stagingTargetPackageDir, {
			recursive: true,
			dereference: true,
			filter: (source) => {
				const base = path.basename(source)
				return !['node_modules', '.git', '.DS_Store'].includes(base)
			}
		})

		await installStagedWorkspaceRuntimeDependencies(stagingTargetPackageDir, packageJson)
		atomicallyReplacePluginDirectory(stagingDir, pluginDir)
	} catch (error) {
		fs.rmSync(stagingDir, { recursive: true, force: true })
		throw error
	}

	return pluginDir
}

export function stageWorkspacePlugin(opts: StageWorkspacePluginOptions): Promise<string> {
	return withOrganizationPluginStoreLock(opts, () => stageWorkspacePluginUnderLock(opts))
}

export function stagePackageDirectoryPlugin(opts: StagePackageDirectoryPluginOptions): Promise<string> {
	return withOrganizationPluginStoreLock(opts, () => stagePackageDirectoryPluginUnderLock(opts))
}

/**
 * Install plugins into the given organization's plugin workspace and update its manifest.
 *
 * @param organizationId
 * @param plugins
 * @param opts
 * @returns
 */
export async function installOrganizationPlugins(
	organizationId: string,
	plugins: string[],
	opts: InstallOrganizationPluginsOptions = {}
): Promise<void> {
	if (!plugins?.length) return
	await withOrganizationPluginStoreLock(opts, async (lease) => {
		const root = getOrganizationPluginRoot(organizationId, opts)
		await fs.promises.mkdir(root, { recursive: true })
		for (const plugin of plugins) {
			await installRegistryArtifact({
				pluginDir: getOrganizationPluginPath(organizationId, opts.runtimeName ?? plugin, opts),
				plugin,
				registry: opts.registry,
				legacyPeerDeps: opts.legacyPeerDeps,
				lease
			})
			if (opts.publishManifest === false) continue
			await updatePluginManifest(
				getOrganizationManifestPath(organizationId, opts),
				(current) => [...current, plugin],
				lease
			)
		}
	})
}

/** A shared-volume lock is also available before Nest/Redis bootstrap. */
export function withOrganizationPluginStoreLock<T>(
	opts: OrganizationPluginStoreOptions,
	action: Parameters<typeof withPluginStoreLock<T>>[1]
) {
	return withPluginStoreLock(
		opts.rootDir ??
			getConfig().assetOptions.pluginPath ??
			path.join(getConfig().assetOptions.serverRoot, 'plugins'),
		action
	)
}

export async function removeOrganizationManifestPlugins(
	organizationId: string,
	names: Set<string>,
	opts: OrganizationPluginStoreOptions
) {
	await withOrganizationPluginStoreLock(opts, async (lease) => {
		const manifestPath = getOrganizationManifestPath(organizationId, opts)
		if (!fs.existsSync(manifestPath)) return
		await updatePluginManifest(
			manifestPath,
			(current) => current.filter((name) => !names.has(normalizePluginName(name))),
			lease
		)
	})
}

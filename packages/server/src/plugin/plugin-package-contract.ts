import * as fs from 'node:fs'
import * as path from 'node:path'

export type StrictPluginPackageManifest = {
	name?: string
	type?: string
	main?: string
	module?: string
	types?: string
	exports?: unknown
}

/** Package formats accepted at the staging boundary. */
export type PluginPackageContract = 'legacy-v1' | 'strict-v2'

/** Resolved package metadata used by staging and archive acceptance. */
export type NormalizedPluginPackage = {
	contract: PluginPackageContract
	packageDir: string
	manifest: StrictPluginPackageManifest
	entrypoints: {
		cjs?: string
		esm?: string
		types?: string
	}
}

/** Canonical package manifest required for newly built plugins. */
export const STRICT_PLUGIN_PACKAGE = {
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
} as const

function isWithinRoot(targetPath: string, rootPath: string) {
	const relative = path.relative(rootPath, targetPath)
	return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

/** Return whether a manifest exactly matches the canonical Strict v2 contract. */
function isStrictPluginPackageManifest(manifest: StrictPluginPackageManifest) {
	return (
		manifest.main === STRICT_PLUGIN_PACKAGE.main &&
		manifest.module === STRICT_PLUGIN_PACKAGE.module &&
		manifest.types === STRICT_PLUGIN_PACKAGE.types &&
		JSON.stringify(manifest.exports) === JSON.stringify(STRICT_PLUGIN_PACKAGE.exports)
	)
}

/** Reject a manifest that is not the canonical package contract. */
export function assertStrictPluginPackageManifest(manifest: StrictPluginPackageManifest, context: string) {
	if (
		manifest.main !== STRICT_PLUGIN_PACKAGE.main ||
		manifest.module !== STRICT_PLUGIN_PACKAGE.module ||
		manifest.types !== STRICT_PLUGIN_PACKAGE.types ||
		JSON.stringify(manifest.exports) !== JSON.stringify(STRICT_PLUGIN_PACKAGE.exports)
	) {
		throw new Error(
			`Plugin package at ${context} must use the strict artifact contract with main '${STRICT_PLUGIN_PACKAGE.main}', ` +
				`module '${STRICT_PLUGIN_PACKAGE.module}', types '${STRICT_PLUGIN_PACKAGE.types}', and the root exports map.`
		)
	}
}

/** Validate every artifact declared by a Strict v2 package manifest. */
export function assertStrictPluginPackageFiles(
	packageDir: string,
	manifest: StrictPluginPackageManifest,
	context = packageDir
) {
	assertStrictPluginPackageManifest(manifest, context)
	for (const entry of [manifest.main, manifest.module, manifest.types]) {
		const entryPath = path.resolve(packageDir, entry as string)
		if (!isWithinRoot(entryPath, packageDir) || !fs.existsSync(entryPath) || !fs.statSync(entryPath).isFile()) {
			throw new Error(`Plugin package at ${context} is missing its declared artifact '${entry}'.`)
		}
	}
}

/** Read the root export condition object from either string or map-style exports. */
function getRootExports(exportsValue: unknown): Record<string, unknown> | string | undefined {
	if (typeof exportsValue === 'string') {
		return exportsValue
	}
	if (!exportsValue || typeof exportsValue !== 'object' || Array.isArray(exportsValue)) {
		return undefined
	}

	const record = exportsValue as Record<string, unknown>
	const root = record['.'] ?? record
	if (typeof root === 'string') {
		return root
	}
	return root && typeof root === 'object' && !Array.isArray(root) ? (root as Record<string, unknown>) : undefined
}

/** Read one supported Node export condition from the package root. */
function readExportPath(root: Record<string, unknown> | string | undefined, key: string) {
	if (typeof root === 'string') {
		return key === 'default' ? root : undefined
	}
	const value = root?.[key]
	if (typeof value === 'string') {
		return value
	}
	if (value && typeof value === 'object' && !Array.isArray(value)) {
		const nested = value as Record<string, unknown>
		for (const candidate of ['default', 'import', 'require']) {
			if (typeof nested[candidate] === 'string') return nested[candidate] as string
		}
	}
	return undefined
}

/** Validate that a Legacy v1 manifest declares at least one runtime entry. */
export function assertPluginPackageManifest(manifest: StrictPluginPackageManifest, context: string) {
	if (isStrictPluginPackageManifest(manifest)) return

	const rootExports = getRootExports(manifest.exports)
	const requireEntry = readExportPath(rootExports, 'require')
	const importEntry = readExportPath(rootExports, 'import')
	const defaultEntry = readExportPath(rootExports, 'default')
	const runtimeEntry = manifest.main ?? manifest.module ?? requireEntry ?? importEntry ?? defaultEntry
	if (typeof runtimeEntry !== 'string' || !runtimeEntry.trim()) {
		throw new Error(
			`Plugin package at ${context} must declare a supported runtime entry through main, module, or exports.`
		)
	}
}

/** Resolve and validate a package-relative artifact without permitting path escape. */
function normalizePackageRelativeEntry(packageDir: string, entry: unknown, context: string, label: string) {
	if (typeof entry !== 'string' || !entry.trim()) return undefined
	const normalized = entry.replace(/\\/g, '/')
	const relativeEntry = normalized.startsWith('./') ? normalized.slice(2) : normalized
	const entryPath = path.resolve(packageDir, relativeEntry)
	if (!isWithinRoot(entryPath, packageDir)) {
		throw new Error(`Plugin package at ${context} declares an unsafe ${label} entry '${entry}'.`)
	}
	if (!fs.existsSync(entryPath) || !fs.statSync(entryPath).isFile()) {
		throw new Error(`Plugin package at ${context} is missing its declared ${label} artifact '${entry}'.`)
	}
	return `./${path.relative(packageDir, entryPath).split(path.sep).join('/')}`
}

/**
 * Resolve a plugin package at the staging boundary without changing the package.
 * Strict v2 is the canonical shape. Legacy v1 accepts the package entry fields
 * used by existing Xpert plugins and records the resolved runtime entries.
 */
export function normalizePluginPackage(
	packageDir: string,
	manifest: StrictPluginPackageManifest,
	context = packageDir
): NormalizedPluginPackage {
	const strict = isStrictPluginPackageManifest(manifest)
	if (strict) {
		assertStrictPluginPackageFiles(packageDir, manifest, context)
		return {
			contract: 'strict-v2',
			packageDir,
			manifest,
			entrypoints: {
				cjs: STRICT_PLUGIN_PACKAGE.main,
				esm: STRICT_PLUGIN_PACKAGE.module,
				types: STRICT_PLUGIN_PACKAGE.types
			}
		}
	}

	const rootExports = getRootExports(manifest.exports)
	const requireEntry = readExportPath(rootExports, 'require')
	const importEntry = readExportPath(rootExports, 'import')
	const defaultEntry = readExportPath(rootExports, 'default')
	const packageIsEsm = manifest.type === 'module'
	const cjsEntry = requireEntry ?? (!packageIsEsm ? manifest.main : undefined)
	const esmEntry = manifest.module ?? importEntry ?? (packageIsEsm ? (manifest.main ?? defaultEntry) : undefined)
	const fallbackEntry = cjsEntry ?? esmEntry ?? defaultEntry

	const entrypoints = {
		cjs: normalizePackageRelativeEntry(packageDir, cjsEntry, context, 'CommonJS'),
		esm: normalizePackageRelativeEntry(packageDir, esmEntry, context, 'ES module'),
		types: normalizePackageRelativeEntry(packageDir, manifest.types, context, 'types')
	}
	if (!entrypoints.cjs && !entrypoints.esm) {
		const fallback = normalizePackageRelativeEntry(packageDir, fallbackEntry, context, 'runtime')
		if (packageIsEsm) entrypoints.esm = fallback
		else entrypoints.cjs = fallback
	}
	if (!entrypoints.cjs && !entrypoints.esm) {
		throw new Error(
			`Plugin package at ${context} must declare a supported runtime entry through main, module, or exports.`
		)
	}

	return {
		contract: 'legacy-v1',
		packageDir,
		manifest,
		entrypoints
	}
}

/** Normalize a package and verify all declared runtime artifacts on disk. */
export function assertPluginPackageFiles(
	packageDir: string,
	manifest: StrictPluginPackageManifest,
	context = packageDir
) {
	return normalizePluginPackage(packageDir, manifest, context)
}

/** Public staging adapter for Strict v2 and Legacy v1 package normalization. */
export const PluginPackageNormalizer = {
	assertManifest: assertPluginPackageManifest,
	normalize: normalizePluginPackage,
	assertFiles: assertPluginPackageFiles
} as const

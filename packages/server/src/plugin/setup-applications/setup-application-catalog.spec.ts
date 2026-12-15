import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getConfig, setConfig } from '@xpert-ai/server-config'
import { init } from 'i18next'
import { readSetupApplicationCatalog } from './setup-application-catalog'

describe('external setup application catalog', () => {
	const originalAssets = { ...getConfig().assetOptions }
	let root: string
	let file: string
	const entry = {
		pluginName: '@acme/plugin-review',
		appName: 'review',
		version: 'latest',
		displayName: { en_US: 'Review', zh_Hans: '审查' }
	}

	beforeAll(async () => {
		await init({ lng: 'en', resources: {} })
	})
	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), 'xpert-application-catalog-'))
		mkdirSync(join(root, 'config'))
		file = join(root, 'config', 'applications.json')
		setConfig({ assetOptions: { ...originalAssets, serverRoot: root } })
	})
	afterEach(() => {
		setConfig({ assetOptions: originalAssets })
		rmSync(root, { recursive: true, force: true })
	})
	const write = (value: unknown) => writeFileSync(file, JSON.stringify(value))

	it('reads user-supplied applications and dependency constraints from the configured server root', () => {
		const pluginDependencies = [{ pluginName: '@acme/plugin-connector', version: '^2.0.0' }]
		write([{ ...entry, pluginDependencies }])
		expect(readSetupApplicationCatalog()).toEqual([{ ...entry, pluginDependencies }])
	})

	it('uses an empty array without adding built-in recommendations', () => {
		write([])
		expect(readSetupApplicationCatalog()).toEqual([])
	})

	it('reads edited content on the next load without rebuilding code', () => {
		write([entry])
		expect(readSetupApplicationCatalog()).toHaveLength(1)
		write([])
		expect(readSetupApplicationCatalog()).toEqual([])
	})

	it('fails clearly when the only configuration file is missing', () => {
		expect(readSetupApplicationCatalog).toThrow('Cannot read application configuration')
		expect(readSetupApplicationCatalog).toThrow(file)
	})

	it('rejects malformed JSON instead of restoring a default list', () => {
		writeFileSync(file, '[invalid-json')
		expect(readSetupApplicationCatalog).toThrow('not valid JSON')
	})

	it.each(
		[
			{ applications: [entry] },
			[{ ...entry, appName: ' ' }],
			[{ ...entry, unexpected: true }],
			[{ ...entry, pluginName: '../other' }],
			[{ ...entry, pluginDependencies: [{ pluginName: '@acme/plugin-connector', version: 'invalid' }] }],
			[entry, entry]
		].map((value) => [value])
	)('rejects invalid or duplicate configuration %#', (value) => {
		write(value)
		expect(readSetupApplicationCatalog).toThrow('Invalid application configuration')
	})
})

import { BadRequestException } from '@nestjs/common'
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { extractPluginArchive } from './plugin-archive'

describe('plugin archive extraction', () => {
	const tempRoots: string[] = []

	afterEach(() => {
		for (const tempRoot of tempRoots.splice(0)) {
			fs.rmSync(tempRoot, { recursive: true, force: true })
		}
	})

	it('extracts tgz archives by file signature even when the upload mimetype looks like zip', async () => {
		const { archivePath, tempRoot } = createTgzPluginArchive()
		tempRoots.push(tempRoot)

		const extracted = await extractPluginArchive({
			buffer: fs.readFileSync(archivePath),
			originalname: 'plugin-uploaded-demo.tgz',
			mimetype: 'application/zip'
		})

		tempRoots.push(extracted.tempDir)
		expect(extracted.originalName).toBe('plugin-uploaded-demo.tgz')
		expect(extracted.packageDir).toBe(path.join(extracted.tempDir, 'package'))
		expect(extracted.packageJson).toEqual(
			expect.objectContaining({
				name: '@xpert-ai/plugin-uploaded-demo',
				version: '0.2.0'
			})
		)
	})

	it('returns a bad request for invalid archives instead of leaking raw extractor errors', async () => {
		const archive = {
			buffer: Buffer.from('this is not a valid zip file'),
			originalname: 'bad.zip',
			mimetype: 'application/zip'
		}

		await expect(extractPluginArchive(archive)).rejects.toBeInstanceOf(BadRequestException)
		await expect(extractPluginArchive(archive)).rejects.toThrow('Failed to extract plugin archive bad.zip')
	})

	it('accepts legacy v1 archives and records the resolved ESM entry', async () => {
		const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'xpert-plugin-archive-legacy-'))
		tempRoots.push(tempRoot)
		const packageDir = path.join(tempRoot, 'package')
		fs.mkdirSync(path.join(packageDir, 'dist'), { recursive: true })
		fs.writeFileSync(
			path.join(packageDir, 'package.json'),
			JSON.stringify({
				name: '@xpert-ai/plugin-legacy',
				version: '0.1.0',
				type: 'module',
				main: './dist/index.js',
				module: './dist/index.js',
				exports: {
					'.': {
						types: './dist/index.d.ts',
						import: './dist/index.js',
						default: './dist/index.js'
					}
				}
			})
		)
		fs.writeFileSync(
			path.join(packageDir, 'dist', 'index.js'),
			"export default { meta: { name: '@xpert-ai/plugin-legacy' } }\n"
		)
		fs.writeFileSync(path.join(packageDir, 'dist', 'index.d.ts'), 'export default unknown\n')
		const archivePath = path.join(tempRoot, 'plugin-legacy.tgz')
		execFileSync('tar', ['-czf', archivePath, '-C', tempRoot, 'package'])

		const extracted = await extractPluginArchive({
			buffer: fs.readFileSync(archivePath),
			originalname: 'plugin-legacy.tgz',
			mimetype: 'application/gzip'
		})
		tempRoots.push(extracted.tempDir)
		expect(extracted.packageContract.contract).toBe('legacy-v1')
		expect(extracted.packageContract.entrypoints.esm).toBe('./dist/index.js')
	})

	it('rejects a legacy archive when its declared runtime artifact is missing', async () => {
		const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'xpert-plugin-archive-legacy-missing-'))
		tempRoots.push(tempRoot)
		const packageDir = path.join(tempRoot, 'package')
		fs.mkdirSync(packageDir, { recursive: true })
		fs.writeFileSync(
			path.join(packageDir, 'package.json'),
			JSON.stringify({ name: '@xpert-ai/plugin-legacy', version: '0.1.0', main: './dist/index.js' })
		)
		const archivePath = path.join(tempRoot, 'plugin-legacy-missing.tgz')
		execFileSync('tar', ['-czf', archivePath, '-C', tempRoot, 'package'])

		await expect(
			extractPluginArchive({
				buffer: fs.readFileSync(archivePath),
				originalname: 'plugin-legacy-missing.tgz',
				mimetype: 'application/gzip'
			})
		).rejects.toThrow(/missing its declared CommonJS artifact '\.\/dist\/index\.js'/)
	})
})

function createTgzPluginArchive() {
	const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'xpert-plugin-archive-test-'))
	const packageDir = path.join(tempRoot, 'package')
	fs.mkdirSync(path.join(packageDir, 'dist'), { recursive: true })
	fs.writeFileSync(
		path.join(packageDir, 'package.json'),
		JSON.stringify({
			name: '@xpert-ai/plugin-uploaded-demo',
			version: '0.2.0',
			main: './index.cjs.js',
			module: './index.esm.js',
			types: './index.d.ts',
			exports: {
				'.': {
					types: './index.d.ts',
					import: './index.esm.js',
					require: './index.cjs.js'
				}
			},
			peerDependencies: {
				'@xpert-ai/plugin-sdk': '^3.8.0'
			}
		})
	)
	fs.writeFileSync(path.join(packageDir, 'index.cjs.js'), 'module.exports = {}')
	fs.writeFileSync(path.join(packageDir, 'index.esm.js'), 'export default {}')
	fs.writeFileSync(path.join(packageDir, 'index.d.ts'), 'export default unknown')

	const archivePath = path.join(tempRoot, 'plugin-uploaded-demo.tgz')
	execFileSync('tar', ['-czf', archivePath, '-C', tempRoot, 'package'])
	return { archivePath, tempRoot }
}

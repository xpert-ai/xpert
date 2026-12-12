import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { assertPluginSdkCompatibility, ensureHostPluginRuntimeLinks } from './plugin-sdk-versioning'

const pluginName = '@test/host-nest'
const hostRoot = process.cwd()
const peers = { '@nestjs/common': '^11.1.6', '@nestjs/core': '^11.1.6' }

describe('host Nest peers for isolated plugins', () => {
	let root: string
	let packageDir: string
	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), 'xpert-host-nest-'))
		packageDir = join(root, 'node_modules', pluginName)
		mkdirSync(packageDir, { recursive: true })
		writeFileSync(join(packageDir, 'package.json'), JSON.stringify({ name: pluginName, peerDependencies: peers }))
	})
	afterEach(() => rmSync(root, { recursive: true, force: true }))

	it.each(Object.keys(peers))('rejects an incompatible or invalid %s peer before loading', (packageName) => {
		for (const range of ['^999.0.0', 'not-a-range']) {
			expect(() =>
				assertPluginSdkCompatibility(
					{
						name: pluginName,
						peerDependencies: { [packageName]: range }
					},
					{ hostVersion: '3.38.0' }
				)
			).toThrow(`${packageName} peer range`)
		}
	})

	it('validates every framework peer before replacing any staged dependency', () => {
		writeFileSync(
			join(packageDir, 'package.json'),
			JSON.stringify({
				name: pluginName,
				peerDependencies: { typeorm: '^0.3.20', ...peers, '@nestjs/core': '^999.0.0' }
			})
		)
		expect(() => ensureHostPluginRuntimeLinks(pluginName, root)).toThrow('@nestjs/core peer range')
		for (const name of ['typeorm', ...Object.keys(peers)]) {
			expect(existsSync(join(root, 'node_modules', name))).toBe(false)
		}
	})

	it('only supplies explicitly declared Nest peers', () => {
		writeFileSync(join(packageDir, 'package.json'), JSON.stringify({ name: pluginName }))
		ensureHostPluginRuntimeLinks(pluginName, root)
		for (const name of Object.keys(peers)) {
			expect(existsSync(join(root, 'node_modules', name))).toBe(false)
		}
	})

	it.each(['missing', 'private copies'])(
		'shares constructors, DI and exception handling with %s',
		(initial) => {
			if (initial === 'private copies') {
				for (const base of [root, packageDir]) {
					for (const name of Object.keys(peers)) {
						const target = join(base, 'node_modules', name)
						mkdirSync(target, { recursive: true })
						writeFileSync(join(target, 'package.json'), JSON.stringify({ name, main: 'index.js' }))
						writeFileSync(join(target, 'index.js'), 'module.exports = { privateCopy: true }')
					}
				}
			}
			ensureHostPluginRuntimeLinks(pluginName, root)
			ensureHostPluginRuntimeLinks(pluginName, root)
			for (const name of Object.keys(peers)) {
				const expected = realpathSync(dirname(require.resolve(`${name}/package.json`)))
				for (const base of [root, packageDir]) {
					expect(realpathSync(join(base, 'node_modules', name))).toBe(expected)
				}
			}
			// Native Node module resolution must prove identity across the installed boundary.
			const script = join(root, 'probe.cjs')
			writeFileSync(
				script,
				`
const {createRequire} = require('node:module');
const host = createRequire(${JSON.stringify(join(hostRoot, 'package.json'))});
const plugin = createRequire(${JSON.stringify(join(packageDir, 'package.json'))});
const common = plugin('@nestjs/common'), core = plugin('@nestjs/core');
const {Test} = host('@nestjs/testing');
class Probe {
  constructor(moduleRef) { this.moduleRef = moduleRef; }
}
common.Injectable()(Probe);
common.Inject(core.ModuleRef)(Probe, undefined, 0);
class PluginModule {}
common.Module({providers: [Probe], exports: [Probe]})(PluginModule);
(async () => {
  const container = await Test.createTestingModule({imports: [PluginModule]}).compile();
  const error = new common.BadRequestException('invalid document');
  let status;
  const adapter = {isHeadersSent: () => false, reply: (_response, _body, code) => {status = code;}};
  new (host('@nestjs/core/exceptions/base-exception-filter').BaseExceptionFilter)(adapter)
    .catch(error, {getArgByIndex: () => ({})});
  const result = {
    sameCommon: common === host('@nestjs/common'),
    sameCore: core === host('@nestjs/core'),
    dependencyInjection: container.get(Probe).moduleRef instanceof host('@nestjs/core').ModuleRef,
    hostException: error instanceof host('@nestjs/common').HttpException,
    status
  };
  await container.close();
  process.stdout.write(JSON.stringify(result));
})().catch(error => {console.error(error); process.exitCode = 1;});
`
			)
			const output = execFileSync(process.execPath, [script], {
				encoding: 'utf8',
				env: { ...process.env, NODE_PATH: '' }
			})
			expect(JSON.parse(output)).toEqual({
				sameCommon: true,
				sameCore: true,
				dependencyInjection: true,
				hostException: true,
				status: 400
			})
		},
		30000
	)
})

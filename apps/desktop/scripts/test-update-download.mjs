import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
const require = createRequire(import.meta.url)
if (process.platform !== 'darwin') throw new Error('This native download fixture currently requires macOS')
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const fixture = fileURLToPath(new URL('../tests/fixtures/update-download.electron.cjs', import.meta.url))
for (const args of process.arch === 'arm64' ? [[], ['--simulate-rosetta']] : [[]]) {
  execFileSync(require('electron'), [fixture, ...args], { env, timeout: 45_000, stdio: 'inherit' })
}

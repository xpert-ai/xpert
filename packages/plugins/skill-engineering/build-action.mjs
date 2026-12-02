import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
const root = new URL('./sandbox-actions/evaluate/', import.meta.url)
const bytes = await readFile(new URL('bundle/runner.mjs', root))
const digest = createHash('sha256').update(bytes).digest('hex')
const tree = createHash('sha256').update(`runner.mjs\0${bytes.length}\0${digest}\n`).digest('hex')
const manifest =
  JSON.stringify(
    {
      name: 'skill_engineering.evaluate',
      version: '1.0.0',
      runtimeProfile: 'compute/node-python/v1',
      runtimeContractVersion: '1',
      bundle: './bundle',
      entrypoint: 'runner.mjs',
      bundleSha256: tree
    },
    null,
    2
  ) + '\n'
if (process.argv.includes('--check')) {
  if (manifest !== (await readFile(new URL('action.json', root), 'utf8')))
    throw new Error('Stale evaluation action bundle')
} else await writeFile(new URL('action.json', root), manifest)

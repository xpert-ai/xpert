import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { buildRemoteReactComponent } from '../../../tools/remote-components/build-remote-react.mjs'
const root = dirname(fileURLToPath(import.meta.url))
for (const entry of ['src/views/workbench/remote-components/workbench']) {
  const component = resolve(root, entry),
    generated = await mkdtemp(resolve(tmpdir(), 'skill-view-build-'))
  try {
    await buildRemoteReactComponent(component, generated)
    for (const name of ['app.js', 'app.css']) {
      // Host error-forwarding code is concatenated before the IIFE; delimit the scripts explicitly.
      const content = (name === 'app.js' ? ';\n' : '') + (await readFile(resolve(generated, name), 'utf8'))
      if (process.argv.includes('--check')) {
        if (content !== (await readFile(resolve(component, name), 'utf8')))
          throw Error(`Stale generated asset: ${entry}/${name}`)
      } else await writeFile(resolve(component, name), content)
    }
  } finally {
    await rm(generated, { recursive: true, force: true })
  }
}

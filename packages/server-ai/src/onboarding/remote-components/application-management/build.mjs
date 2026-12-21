import { readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
    buildRemoteReactComponent,
    verifyRemoteReactComponent
} from '../../../../../../tools/remote-components/build-remote-react.mjs'

// Include only the fallback artwork. The API has no dependency on the Desktop runtime or build.
const root = dirname(fileURLToPath(import.meta.url))
const presets = Array.from({ length: 8 }, (_, index) => {
    const url = new URL(
        `../../../../../../apps/desktop/src/avatar/images/portraits/avatar-0${index + 1}.webp`,
        import.meta.url
    )
    return 'data:image/webp;base64,' + readFileSync(url).toString('base64')
})
const options = { define: { __APPLICATION_PORTRAITS__: JSON.stringify(presets) } }
if (process.argv.includes('--check')) await verifyRemoteReactComponent(root, options)
else await buildRemoteReactComponent(root, root, options)

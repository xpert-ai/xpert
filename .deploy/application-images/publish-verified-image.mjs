// Invariants: publish the saved, health-checked image, never a rebuild. Existing
// version/SHA tags must identify that same image; only channel aliases may move.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { runDocker } from './docker-command.mjs'
import { canPromoteImage } from './image-promotion.mjs'

const digestPattern = /^sha256:[a-f0-9]{64}$/
function remoteImageIds(tag, run) {
  let raw
  try {
    raw = run(['buildx', 'imagetools', 'inspect', '--raw', tag])
  } catch (error) {
    const message = String(error.stderr || error.message)
    if (
      typeof error.status === 'number' &&
      (/manifest unknown|MANIFEST_UNKNOWN/i.test(message) || message.includes(`${tag}: not found`))
    )
      return null
    throw error
  }
  const manifest = JSON.parse(raw)
  // Containerd stores use the manifest/index digest as .Id; classic stores use
  // the config digest. Hash the exact registry bytes, including any whitespace.
  const ids = [`sha256:${createHash('sha256').update(raw).digest('hex')}`]
  if (manifest.config?.digest) {
    assert.match(manifest.config.digest, digestPattern)
    return [...ids, manifest.config.digest]
  }
  // Earlier Buildx releases may have attached provenance to a single-platform index.
  const linux = manifest.manifests?.filter(
    (entry) => entry.platform?.os === 'linux' && entry.platform?.architecture === 'amd64'
  )
  assert.equal(linux?.length, 1, `Cannot verify existing image ${tag}`)
  assert.match(linux[0].digest, digestPattern)
  const repository = tag.includes('@') ? tag.split('@')[0] : tag.slice(0, tag.lastIndexOf(':'))
  const child = JSON.parse(run(['buildx', 'imagetools', 'inspect', '--raw', `${repository}@${linux[0].digest}`]))
  assert.match(child.config?.digest ?? '', digestPattern)
  return [...ids, linux[0].digest, child.config.digest]
}

export function publishVerifiedImage({
  image,
  verifiedId,
  tags,
  version,
  sha,
  run = runDocker,
  shouldPromote = () => true
}) {
  assert.match(verifiedId, digestPattern)
  assert.match(sha, /^[a-f0-9]{40}$/)
  const candidate = version.match(/^\d+\.\d+\.\d+-candidate\.develop\.([a-f0-9]{12})$/)
  const revisionTag = `sha-${sha}`
  if (candidate) assert.equal(candidate[1], sha.slice(0, 12))
  else if (version !== revisionTag) assert.match(version, /^\d+\.\d+\.\d+$/)
  const [local] = JSON.parse(run(['image', 'inspect', image]))
  assert.equal(local.Id, verifiedId, 'Loaded image differs from the health-checked artifact')
  assert.equal(local.Config?.Labels?.['org.opencontainers.image.revision'], sha)
  assert.equal(local.Config?.Labels?.['org.opencontainers.image.version'], version)
  const immutable = new Set([version, revisionTag])
  const aliases = new Set(candidate ? ['develop-candidate'] : ['main', 'latest'])
  assert.ok(tags.length, 'No image tags selected')
  const planned = [...new Set(tags)].map((tag) => {
    assert.match(tag, /^[a-z0-9][a-z0-9._/-]*:[A-Za-z0-9_.-]+$/)
    const value = tag.slice(tag.lastIndexOf(':') + 1)
    assert.ok(immutable.has(value) || aliases.has(value), `Unexpected release tag: ${tag}`)
    if (aliases.has(value)) return { tag, alias: true, exists: false }
    const existingIds = remoteImageIds(tag, run)
    assert.ok(existingIds === null || existingIds.includes(verifiedId), `Refusing to overwrite immutable image ${tag}`)
    return { tag, alias: false, exists: existingIds !== null }
  })
  // Check every immutable target before writing; move aliases only after all mirrors succeed.
  const push = (entry) => {
    run(['tag', image, entry.tag])
    run(['push', entry.tag])
    console.log(`Published ${entry.tag}`)
  }
  planned.filter((entry) => !entry.alias && !entry.exists).forEach(push)
  if (shouldPromote()) planned.filter((entry) => entry.alias).forEach(push)
  else console.log('A newer main change superseded this image. Keeping the current channel aliases.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  publishVerifiedImage({
    image: process.env.LOCAL_IMAGE,
    verifiedId: readFileSync(process.env.VERIFIED_IMAGE_ID_FILE, 'utf8').trim(),
    tags: (process.env.IMAGE_TAGS ?? '').split('\n').filter(Boolean),
    version: process.env.IMAGE_VERSION,
    sha: process.env.IMAGE_SHA,
    shouldPromote: () => {
      const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }).trim()
      const head = git('ls-remote', '--exit-code', 'origin', 'refs/heads/main').split('\t')[0]
      // Recovery has already checked its own stricter unchanged-input boundary.
      if (process.env.IMAGE_PROMOTION_SHA) return head === process.env.IMAGE_PROMOTION_SHA
      assert.match(head, /^[a-f0-9]{40}$/)
      if (head !== process.env.IMAGE_SHA) git('fetch', '--no-tags', 'origin', head)
      return canPromoteImage({ imageName: process.env.IMAGE_NAME, sha: process.env.IMAGE_SHA, head, git })
    }
  })
}

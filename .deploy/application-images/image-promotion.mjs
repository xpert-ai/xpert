// A later unrelated main commit must not strand a verified image. Later changes
// to this image's inputs prevent alias promotion; immutable tags remain unchanged.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { affectsImage, services } from './services.mjs'

export function canPromoteImage({
  imageName,
  sha,
  head,
  git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }).trim()
}) {
  assert.match(sha, /^[a-f0-9]{40}$/)
  assert.match(head, /^[a-f0-9]{40}$/)
  const service = services.find((entry) => entry.image_name === imageName)
  assert.ok(service, 'Unknown application image')
  git('merge-base', '--is-ancestor', sha, head)
  const paths = git('diff', '--no-renames', '--name-only', '-z', sha, head, '--').split('\0').filter(Boolean)
  return !affectsImage(service, paths)
}

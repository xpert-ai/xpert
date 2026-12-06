import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

// These authored, local fixtures verify the Action protocol, not the compute runtime's isolation policy.
const runner = fileURLToPath(new URL('../sandbox-actions/evaluate/bundle/runner.mjs', import.meta.url))
const file = (path, source) => {
  const bytes = Buffer.from(source)
  return {
    path,
    base64: bytes.toString('base64'),
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    executable: false
  }
}
const echo = file(
  'run.mjs',
  `let input = ''; for await (const chunk of process.stdin) input += chunk; console.log(JSON.stringify(JSON.parse(input)))`
)
async function run(files = [echo], payload = {}, ambient = {}) {
  const root = await mkdtemp(join(tmpdir(), 'skill-action-test-'))
  try {
    await writeFile(join(root, 'package.json'), JSON.stringify({ files }))
    await writeFile(
      join(root, 'request.json'),
      JSON.stringify({
        payload: { interpreter: 'node', entrypoint: 'run.mjs', input: '{"meters":"1.234500"}', ...payload }
      })
    )
    const child = spawnSync(
      process.execPath,
      [runner, '--request', join(root, 'request.json'), '--output', join(root, 'output')],
      { encoding: 'utf8', timeout: 20000, env: { ...process.env, ...ambient } }
    )
    let result = null
    try {
      result = JSON.parse(await readFile(join(root, 'output/result.json'), 'utf8'))
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    return { code: child.status, stderr: child.stderr, result }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test('executes the supplied package and returns output without expected answers or verdicts', async () => {
  assert.deepEqual(await run(), { code: 0, stderr: '', result: { completed: true, value: { meters: '1.234500' } } })
})
test('runs Python packages with the same stdin JSON protocol', async () => {
  const result = await run([file('run.py', 'import json,sys\nprint(json.dumps(json.load(sys.stdin)))')], {
    interpreter: 'python3',
    entrypoint: 'run.py'
  })
  assert.deepEqual(result.result, { completed: true, value: { meters: '1.234500' } })
})
test('does not forward ambient credentials to candidate processes', async () => {
  const result = await run(
    [file('run.mjs', 'console.log(JSON.stringify(Object.keys(process.env).sort()))')],
    {},
    {
      SKILL_TEST_CREDENTIAL: 'test-only-sentinel'
    }
  )
  assert.equal(result.result.completed, true)
  // macOS can inject this locale key when the child Node runtime initializes.
  const keys = result.result.value.filter((key) => process.platform !== 'darwin' || key !== '__CF_USER_TEXT_ENCODING')
  assert.deepEqual(keys, ['HOME', 'PATH', 'PYTHONDONTWRITEBYTECODE'])
})
test('reports nonzero exits and invalid JSON as incomplete', async () => {
  for (const code of ['process.exit(1)', 'console.log("not json")']) {
    const result = await run([file('run.mjs', code)])
    assert.deepEqual(result.result, { completed: false, value: null })
  }
})
test('bounds combined output rather than accepting an oversized candidate result', async () => {
  const result = await run([file('run.mjs', 'console.log("x".repeat(1024 * 1024 + 1))')])
  assert.deepEqual(result.result, { completed: false, value: null })
})
test('rejects path traversal, duplicate paths and missing entrypoints before execution', async () => {
  for (const files of [[file('../outside', 'x')], [echo, echo], [file('other.mjs', 'x')], [file('.git/config', 'x')]]) {
    const result = await run(files)
    assert.notEqual(result.code, 0)
    assert.match(result.stderr, /EXPORT_INPUT_INVALID/)
    assert.equal(result.result, null)
  }
})
test('rejects incorrect hashes, sizes and unsupported interpreters', async () => {
  for (const files of [[{ ...echo, sha256: '0'.repeat(64) }], [{ ...echo, size: echo.size + 1 }]]) {
    const result = await run(files)
    assert.notEqual(result.code, 0)
    assert.equal(result.result, null)
  }
  assert.notEqual((await run([echo], { interpreter: 'bash' })).code, 0)
})
test('detects modification of the evaluated package', async () => {
  const code =
    'import {chmodSync,writeFileSync} from "node:fs"; chmodSync("run.mjs",0o600); writeFileSync("run.mjs","changed"); console.log("{}")'
  const result = await run([file('run.mjs', code)])
  assert.notEqual(result.code, 0)
  assert.match(result.stderr, /EXPORT_INPUT_INVALID/)
  assert.equal(result.result, null)
})

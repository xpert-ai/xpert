import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const script = fileURLToPath(new URL('../scripts/prepare-nsjail-disk.sh', import.meta.url))

function run(t, overrides = {}) {
  const root = mkdtempSync(join(tmpdir(), 'nsjail-disk-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const log = join(root, 'commands.log')
  writeFileSync(log, '')
  // Never run real sudo, cleanup or Docker commands in this regression suite.
  for (const name of ['sudo', 'docker', 'df']) {
    const executable = join(root, name)
    writeFileSync(
      executable,
      `#!/bin/sh\nprintf '%s\\n' '${name}'" $*" >> "$TEST_COMMAND_LOG"\n` +
        (name === 'df'
          ? `available="$TEST_AVAILABLE_KIB"\n[ ! -f "$TEST_CLEANED" ] || available="$TEST_AFTER_AVAILABLE_KIB"\nprintf 'Filesystem 1024-blocks Used Available Capacity Mounted\\n/dev/test 99999999 1 %s 1%% /\\n' "$available"\n`
          : name === 'sudo'
            ? `: > "$TEST_CLEANED"\n`
            : '')
    )
    chmodSync(executable, 0o755)
  }
  const result = spawnSync('bash', [script], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${root}:${process.env.PATH}`,
      GITHUB_ACTIONS: 'true',
      RUNNER_ENVIRONMENT: 'github-hosted',
      RUNNER_OS: 'Linux',
      TEST_AVAILABLE_KIB: String(30 * 1024 * 1024),
      TEST_AFTER_AVAILABLE_KIB: String(30 * 1024 * 1024),
      TEST_CLEANED: join(root, 'cleaned'),
      TEST_COMMAND_LOG: log,
      ...overrides
    }
  })
  return { ...result, commands: readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) }
}

test('sufficient capacity skips cleanup and Docker diagnostics, including the exact threshold', (t) => {
  for (const capacity of [25, 30]) {
    const result = run(t, { TEST_AVAILABLE_KIB: String(capacity * 1024 * 1024) })
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(result.commands, ['df -Pk /var/lib/docker'])
    assert.match(result.stdout, /skipping SDK cleanup/)
  }
})

test('low capacity cleans only unused SDKs and rechecks the Docker filesystem', (t) => {
  const result = run(t, { TEST_AVAILABLE_KIB: String(20 * 1024 * 1024) })
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(
    result.commands.filter((command) => command.startsWith('sudo ')),
    [
      'sudo rm -rf -- /usr/local/lib/android /usr/share/dotnet /usr/share/swift /usr/local/.ghcup /opt/ghc /opt/hostedtoolcache/CodeQL',
      'sudo apt-get clean'
    ]
  )
  assert.equal(result.commands.filter((command) => command === 'df -Pk /var/lib/docker').length, 2)
  assert.doesNotMatch(result.commands.join('\n'), /prune/)
})

test('local, self-hosted and non-Linux environments fail before any cleanup', (t) => {
  for (const overrides of [
    { GITHUB_ACTIONS: '' },
    { RUNNER_ENVIRONMENT: 'self-hosted' },
    { RUNNER_ENVIRONMENT: '' },
    { RUNNER_OS: 'macOS' }
  ]) {
    const result = run(t, overrides)
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /Refusing SDK cleanup/)
    assert.deepEqual(result.commands, [])
  }
})

test('cleanup cannot authorize a build with insufficient or unreadable remaining capacity', (t) => {
  for (const available of [String(25 * 1024 * 1024 - 1), 'unknown']) {
    const result = run(t, { TEST_AVAILABLE_KIB: '1', TEST_AFTER_AVAILABLE_KIB: available })
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /requires at least 25 GiB free|Cannot read available space/)
  }
  const unreadable = run(t, { TEST_AVAILABLE_KIB: 'unknown' })
  assert.notEqual(unreadable.status, 0)
  assert.deepEqual(unreadable.commands, ['df -Pk /var/lib/docker'])
})

test('the single image build reserves space before building and retains all probes and diagnostics', () => {
  const workflow = readFileSync(new URL('../workflows/build-application-images.yml', import.meta.url), 'utf8')
  const reserve = workflow.indexOf('run: bash .github/scripts/prepare-nsjail-disk.sh')
  const build = workflow.indexOf('uses: docker/build-push-action@v6')
  const probe = workflow.indexOf('run: node "$HEALTH_CHECK" "$LOCAL_IMAGE"')
  assert.ok(reserve >= 0 && reserve < build && build < probe)
  assert.match(workflow, /name: Reserve disk space[^\n]*\n\s+if: matrix.image_name == 'xpert-nsjail-runner'/)
  assert.match(
    workflow,
    /name: Report Runner build disk usage\n\s+if: always\(\) && matrix.image_name == 'xpert-nsjail-runner'/
  )
  const probeScript = readFileSync(new URL('../../.deploy/nsjail-runner/check-image.cjs', import.meta.url), 'utf8')
  for (const file of [
    'poc_validate.py',
    'test_workspace_identity.py',
    'verify_app_data.py',
    'verify_compute.py',
    'verify_documents.py'
  ]) {
    assert.ok(probeScript.includes(`'exec', name, 'python3', '/app/${file}'`))
  }
})

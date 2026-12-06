import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { developmentApiEnvironment, runApiWorkflow, runCommand, superviseApi } from './start-api.mjs'

function recordRuns(failAt) {
  const calls = []
  return {
    calls,
    run: async (command, args, options) => {
      calls.push({ command, args, options })
      if (calls.length === failAt) throw new Error('Fixture failure')
    },
    log: () => {}
  }
}

function actions(calls) {
  return calls.map(({ args }) =>
    args.includes('--action') ? args.at(-1) : args[0].endsWith('main.js') ? 'serve' : args.join(' ')
  )
}

test('local replica identity survives restarts and isolates checkouts and listener ports', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'xpert-api-identity-'))
  try {
    const other = path.join(root, 'other')
    await mkdir(other)
    await writeFile(path.join(root, '.env'), 'PORT=3333\nUNRELATED_SECRET=keep-private\n')
    const env = { HOSTNAME: 'shared-local-host' }
    const first = developmentApiEnvironment(env, root)
    assert.equal(first.XPERT_INSTANCE_ID, developmentApiEnvironment(env, root).XPERT_INSTANCE_ID)
    assert.equal(first.XPERT_INSTANCE_ID, developmentApiEnvironment({ ...env, PORT: '3333' }, root).XPERT_INSTANCE_ID)
    assert.notEqual(
      first.XPERT_INSTANCE_ID,
      developmentApiEnvironment({ ...env, PORT: '3334' }, root).XPERT_INSTANCE_ID
    )
    assert.notEqual(
      first.XPERT_INSTANCE_ID,
      developmentApiEnvironment({ ...env, PORT: '3333' }, other).XPERT_INSTANCE_ID
    )
    assert.equal(first.UNRELATED_SECRET, undefined, 'identity lookup must not export dotenv secrets')
    assert.deepEqual(env, { HOSTNAME: 'shared-local-host' }, 'caller environment is not mutated')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('explicit replica identity respects environment precedence and the configured dotenv path', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'xpert-api-config-'))
  try {
    await writeFile(path.join(root, '.env'), 'XPERT_INSTANCE_ID=from-file\n')
    await writeFile(path.join(root, 'custom.env'), 'XPERT_INSTANCE_ID=custom-file\n')
    assert.equal(developmentApiEnvironment({}, root).XPERT_INSTANCE_ID, 'from-file')
    assert.equal(developmentApiEnvironment({ XPERT_INSTANCE_ID: 'explicit' }, root).XPERT_INSTANCE_ID, 'explicit')
    assert.equal(developmentApiEnvironment({ DOTENV_CONFIG_PATH: 'custom.env' }, root).XPERT_INSTANCE_ID, 'custom-file')
    assert.match(developmentApiEnvironment({ DOTENV_CONFIG_PATH: 'absent.env' }, root).XPERT_INSTANCE_ID, /^local-api-/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('local supervisor repeats the complete gate after clean exit and stops on failed replacement', async () => {
  const fixture = recordRuns(8)
  await assert.rejects(superviseApi(fixture), /Apply database changes failed/)
  assert.deepEqual(actions(fixture.calls), [
    'pnpm b:p:all',
    'pnpm nx build api --configuration=development',
    'apply',
    'verify',
    'serve',
    'pnpm b:p:all',
    'pnpm nx build api --configuration=development',
    'apply'
  ])
  assert.equal(fixture.calls[4].options.env.XPERT_INSTANCE_ID, fixture.calls[7].options.env.XPERT_INSTANCE_ID)
})

test('local supervisor does not retry a failed API or repeat one-shot commands', async () => {
  const failure = recordRuns(5)
  await assert.rejects(superviseApi(failure), /Serve API failed/)
  assert.equal(failure.calls.length, 5)
  for (const mode of ['build', 'schema', 'baseline']) {
    const fixture = recordRuns()
    await superviseApi({ ...fixture, mode })
    assert.equal(fixture.calls.length, mode === 'build' ? 2 : mode === 'schema' ? 4 : 5)
    assert.ok(!actions(fixture.calls).includes('serve'))
  }
})

test('stopping the launcher after clean API exit prevents another boot', async () => {
  const controller = new AbortController()
  const fixture = recordRuns()
  await assert.rejects(
    superviseApi({
      ...fixture,
      signal: controller.signal,
      run: async (...args) => {
        await fixture.run(...args)
        if (fixture.calls.length === 5) controller.abort(new Error('Operator stop'))
      }
    }),
    /Operator stop/
  )
  assert.equal(fixture.calls.length, 5)
})

test('every startup builds migration assets, applies and verifies before serving the same bundle', async () => {
  const fixture = recordRuns()
  for (let attempt = 0; attempt < 2; attempt++) await runApiWorkflow(fixture)
  const expected = ['pnpm b:p:all', 'pnpm nx build api --configuration=development', 'apply', 'verify', 'serve']
  assert.deepEqual(actions(fixture.calls), [...expected, ...expected])
  assert.equal(fixture.calls[2].args[0], fixture.calls[4].args[0])
  assert.equal(fixture.calls[3].args[0], fixture.calls[4].args[0])
  assert.ok(fixture.calls.every(({ options }) => options.env.NODE_ENV === 'development'))
})

test('prepared builds must verify before migration and still apply/verify on every restart', async () => {
  const fixture = recordRuns()
  await runApiWorkflow({ ...fixture, preparedBuild: '/private/test-state' })
  assert.equal(fixture.calls[0].command, 'python3')
  assert.deepEqual(fixture.calls[0].args.slice(-4), ['--state', '/private/test-state', '--verify', 'api'])
  assert.deepEqual(actions(fixture.calls).slice(1), ['apply', 'verify', 'serve'])
  const failure = recordRuns(1)
  await assert.rejects(runApiWorkflow({ ...failure, preparedBuild: '/stale-state' }), /Verify prepared build failed/)
  assert.equal(failure.calls.length, 1)
})

test('phase timing identifies failed startup without exposing command or error values', async () => {
  const lines = []
  const fixture = recordRuns(3)
  await assert.rejects(runApiWorkflow({ ...fixture, log: (line) => lines.push(line) }), /failed/)
  const events = lines
    .filter((line) => line.startsWith('XPERT_DEV_PHASE '))
    .map((line) => JSON.parse(line.slice('XPERT_DEV_PHASE '.length)))
  assert.deepEqual(
    events.map(({ phase, status }) => [phase, status]),
    [
      ['build_libraries', 'running'],
      ['build_libraries', 'completed'],
      ['build_api', 'running'],
      ['build_api', 'completed'],
      ['schema_apply', 'running'],
      ['schema_apply', 'failed']
    ]
  )
  assert.ok(events.every(({ elapsedMs, at }) => elapsedMs >= 0 && Number.isFinite(Date.parse(at))))
  assert.ok(!JSON.stringify(events).includes('Fixture failure'))
})

test('explicit build-only completes compilation without database changes or serving', async () => {
  const fixture = recordRuns()
  await runApiWorkflow({ ...fixture, mode: 'build' })
  assert.deepEqual(actions(fixture.calls), ['pnpm b:p:all', 'pnpm nx build api --configuration=development'])
  await assert.rejects(runApiWorkflow({ ...fixture, mode: 'build', preparedBuild: '/state' }), /cannot consume/)
})

for (const [index, name] of ['libraries', 'API build', 'apply', 'verify'].entries()) {
  test(`${name} failure stops startup without serving or adopting a baseline`, async () => {
    const fixture = recordRuns(index + 1)
    await assert.rejects(runApiWorkflow(fixture), /failed; API was not started/)
    assert.equal(fixture.calls.length, index + 1)
    assert.ok(!actions(fixture.calls).includes('serve'))
    assert.ok(!actions(fixture.calls).includes('baseline'))
  })
}

test('schema maintenance exits after verification; baseline adoption is explicit and must pass', async () => {
  const schema = recordRuns()
  await runApiWorkflow({ ...schema, mode: 'schema' })
  assert.deepEqual(actions(schema.calls).slice(2), ['apply', 'verify'])
  const baseline = recordRuns()
  await runApiWorkflow({ ...baseline, mode: 'baseline' })
  assert.deepEqual(actions(baseline.calls).slice(2), ['baseline', 'apply', 'verify'])
  const failure = recordRuns(3)
  await assert.rejects(runApiWorkflow({ ...failure, mode: 'baseline' }), /Fixture failure/)
  assert.deepEqual(actions(failure.calls).slice(2), ['baseline'])
})

test('debug only opens the inspector on the final API, preserving the schema gate', async () => {
  const fixture = recordRuns()
  await runApiWorkflow({ ...fixture, inspect: true })
  assert.ok(fixture.calls.slice(0, -1).every(({ args }) => !args.some((arg) => arg.startsWith('--inspect'))))
  assert.equal(fixture.calls.at(-1).args[0], '--inspect=127.0.0.1:9229')
  assert.equal(fixture.calls.at(-1).args[1], fixture.calls[2].args[0])
})

test('cancellation between stages never proceeds to database mutation or serving', async () => {
  const controller = new AbortController()
  let count = 0
  await assert.rejects(
    runApiWorkflow({
      signal: controller.signal,
      log: () => {},
      run: async () => {
        count++
        controller.abort(new Error('Fixture cancellation'))
      }
    }),
    /Fixture cancellation/
  )
  assert.equal(count, 1)
})

test('real subprocess exit codes and missing executables reject the gate', async () => {
  const options = { cwd: process.cwd(), env: process.env, stdio: 'ignore' }
  await runCommand(process.execPath, ['-e', 'process.exit(0)'], options)
  await assert.rejects(runCommand(process.execPath, ['-e', 'process.exit(7)'], options), /7/)
  await assert.rejects(runCommand('xpert-nonexistent-command-fixture', [], options), /ENOENT/)
})

async function waitFor(check) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await check()) return
    await delay(50)
  }
  assert.fail('Timed out waiting for subprocess fixture')
}

function isAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    if (error.code === 'ESRCH') return false
    throw error
  }
}

test(
  'restart cancellation kills the child and a descendant that ignores SIGTERM',
  {
    skip: process.platform === 'win32',
    timeout: 15_000
  },
  async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'xpert-api-start-'))
    const pidFile = path.join(directory, 'ready.json')
    const controller = new AbortController()
    const descendant = `
    process.on('SIGTERM', () => {});
    require('node:fs').writeFileSync(process.env.FIXTURE_PID_FILE, JSON.stringify([process.ppid, process.pid]));
    setInterval(() => {}, 1000);
  `
    const parent = `
    require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(descendant)}], { stdio: 'ignore' });
    setInterval(() => {}, 1000);
  `
    const running = runCommand(process.execPath, ['-e', parent], {
      cwd: directory,
      env: { ...process.env, FIXTURE_PID_FILE: pidFile },
      signal: controller.signal,
      stdio: 'ignore'
    })
    const rejected = assert.rejects(running, /Fixture restart/)
    let pids = []
    try {
      await waitFor(async () => {
        try {
          pids = JSON.parse(await readFile(pidFile, 'utf8'))
          return true
        } catch {
          return false
        }
      })
      controller.abort(new Error('Fixture restart'))
      await rejected
      await waitFor(() => pids.every((pid) => !isAlive(pid)))
    } finally {
      if (!controller.signal.aborted) controller.abort(new Error('Fixture restart'))
      await rejected
      for (const pid of pids) if (isAlive(pid)) process.kill(pid, 'SIGKILL')
      await rm(directory, { recursive: true, force: true })
    }
  }
)

test('supported local entrypoints and watched SQL use the gate without watching generated bundles', async () => {
  const readJson = async (relative) => JSON.parse(await readFile(new URL(`../../${relative}`, import.meta.url), 'utf8'))
  const { scripts } = await readJson('package.json')
  const normal = await readJson('nodemon.json')
  const debug = await readJson('nodemon-debug.json')
  assert.equal(scripts['start:api'], 'nodemon --config nodemon.json')
  assert.equal(scripts['start:api:dev'], 'pnpm start:api')
  assert.equal(scripts['start:api:debug'], 'nodemon --config nodemon-debug.json')
  assert.equal(normal.exec, 'node tools/scripts/start-api.mjs')
  assert.equal(debug.exec, `${normal.exec} --inspect`)
  for (const config of [normal, debug]) {
    assert.equal(config.signal, 'SIGTERM')
    assert.ok(config.ext.split(',').includes('sql'))
    assert.ok(config.watch.includes('.deploy/api/database-migrations.json'))
    assert.ok(config.watch.includes('packages/contracts/src'))
    assert.ok(config.ignore.includes('**/dist/**'))
    assert.ok(config.ignore.includes('**/remote-components/**/app.js'))
  }
})

test(
  'real API and nodemon restarts preserve identity, rerun the gate and stop after a failed upgrade',
  {
    skip: process.platform === 'win32',
    timeout: 30_000
  },
  async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'xpert-api-watch-'))
    const eventsFile = path.join(root, 'events.jsonl')
    const sqlFile = path.join(root, 'packages/server/src/example/migrations/change.sql')
    const outputFile = path.join(root, 'packages/server-ai/src/example/remote-components/view/app.js')
    const failureFile = path.join(root, 'fail-apply')
    const events = async () => {
      try {
        return (await readFile(eventsFile, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse)
      } catch (error) {
        if (error.code === 'ENOENT') return []
        throw error
      }
    }
    const record = `
    const fs = require('node:fs');
    const record = stage => fs.appendFileSync(process.env.FIXTURE_EVENTS, JSON.stringify({stage, pid: process.pid, parent: process.ppid, instanceId: process.env.XPERT_INSTANCE_ID}) + '\\n');
  `
    let watcher
    let closed
    let output = ''
    try {
      for (const dir of [
        'bin',
        'tools/scripts',
        'dist/apps/api',
        path.dirname(path.relative(root, sqlFile)),
        path.dirname(path.relative(root, outputFile))
      ]) {
        await mkdir(path.join(root, dir), { recursive: true })
      }
      await copyFile(new URL('./start-api.mjs', import.meta.url), path.join(root, 'tools/scripts/start-api.mjs'))
      await copyFile(new URL('../../nodemon.json', import.meta.url), path.join(root, 'nodemon.json'))
      await writeFile(sqlFile, '-- initial\n')
      await writeFile(outputFile, '// initial\n')
      // Exercise the real launcher/watcher with harmless build and database commands.
      await writeFile(
        path.join(root, 'bin/corepack'),
        `#!/usr/bin/env node\n${record}
      record(process.argv.includes('b:p:all') ? 'build-libraries' : 'build-api');
    `,
        { mode: 0o755 }
      )
      await writeFile(
        path.join(root, 'dist/apps/api/main.js'),
        `${record}
      const actionIndex = process.argv.indexOf('--action');
      const action = actionIndex < 0 ? 'serve' : process.argv[actionIndex + 1];
      record(action);
      if (action === 'apply' && fs.existsSync(process.env.FIXTURE_FAILURE)) process.exit(7);
      if (action === 'serve') {
        process.on('SIGTERM', () => process.exit(0));
        setInterval(() => {}, 1000);
      }
    `
      )
      const require = createRequire(import.meta.url)
      watcher = spawn(process.execPath, [require.resolve('nodemon/bin/nodemon.js'), '--config', 'nodemon.json'], {
        cwd: root,
        env: {
          ...process.env,
          PATH: `${path.join(root, 'bin')}${path.delimiter}${process.env.PATH}`,
          FIXTURE_EVENTS: eventsFile,
          FIXTURE_FAILURE: failureFile
        },
        stdio: ['ignore', 'pipe', 'pipe']
      })
      watcher.stdout.on('data', (data) => {
        output += data
      })
      watcher.stderr.on('data', (data) => {
        output += data
      })
      closed = new Promise((resolve) => watcher.once('close', resolve))
      await waitFor(async () => (await events()).filter(({ stage }) => stage === 'serve').length === 1)
      await delay(300)
      // Match the coordinated API shutdown: its child exits successfully while
      // the local launcher remains responsible for the replacement generation.
      const firstApi = (await events())[4]
      process.kill(firstApi.pid, 'SIGTERM')
      await waitFor(async () => (await events()).filter(({ stage }) => stage === 'serve').length === 2)
      const secondApi = (await events())[9]
      assert.notEqual(firstApi.pid, secondApi.pid)
      assert.equal(firstApi.parent, secondApi.parent)
      assert.ok(firstApi.instanceId)
      assert.equal(firstApi.instanceId, secondApi.instanceId)
      assert.equal(isAlive(firstApi.pid), false)
      await writeFile(outputFile, '// generated bundle must not restart startup\n')
      await delay(500)
      assert.equal((await events()).length, 10, output)
      await writeFile(sqlFile, '-- source change\n')
      await waitFor(async () => (await events()).filter(({ stage }) => stage === 'serve').length === 3)
      const expected = ['build-libraries', 'build-api', 'apply', 'verify', 'serve']
      assert.deepEqual(
        (await events()).map(({ stage }) => stage),
        [...expected, ...expected, ...expected],
        output
      )
      const previousApi = secondApi.pid
      assert.equal(isAlive(previousApi), false, 'previous API must exit before its replacement starts')
      assert.equal((await events())[14].instanceId, firstApi.instanceId, 'watcher replacement keeps replica identity')
      await writeFile(failureFile, 'fail')
      await writeFile(sqlFile, '-- failing migration\n')
      await waitFor(() => output.includes('app crashed'))
      assert.deepEqual(
        (await events()).map(({ stage }) => stage),
        [...expected, ...expected, ...expected, 'build-libraries', 'build-api', 'apply'],
        output
      )
      assert.equal(isAlive((await events())[14].pid), false)
    } finally {
      watcher?.kill('SIGTERM')
      if (closed) await closed
      // Best-effort cleanup also covers assertion failures in the fixture.
      for (const event of await events()) {
        for (const pid of [event.pid, event.parent]) {
          if (pid !== process.pid && isAlive(pid)) process.kill(pid, 'SIGKILL')
        }
      }
      await rm(root, { recursive: true, force: true })
    }
  }
)

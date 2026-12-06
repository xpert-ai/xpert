#!/usr/bin/env node

// Local startup owns the complete build → apply → verify → serve sequence.
// Every restart must pass the schema gate; verified process-mode builds may be reused.
// Baseline adoption is explicit, and the API itself continues to disable DDL.
// Stop the active process tree before exiting so restarts cannot leave an old API running.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { hostname } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { parseEnv } from 'node:util'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import process from 'node:process'

const workspaceRoot = fileURLToPath(new URL('../../', import.meta.url))

export function developmentApiEnvironment(env, root = workspaceRoot) {
  let local = {}
  try {
    local = parseEnv(readFileSync(path.resolve(root, env.DOTENV_CONFIG_PATH || '.env'), 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  const explicitId = env.XPERT_INSTANCE_ID ?? local.XPERT_INSTANCE_ID
  const port = (env.PORT ?? local.PORT) || '3000'
  // A local replica survives process replacement; bootId still identifies each boot.
  // Distinct checkouts/listeners must never acknowledge each other's restart.
  const identity = createHash('sha256')
    .update(JSON.stringify([hostname(), realpathSync(root), port]))
    .digest('hex')
  return { ...env, NODE_ENV: 'development', XPERT_INSTANCE_ID: explicitId || `local-api-${identity.slice(0, 24)}` }
}

export function runCommand(command, args, { cwd, env, signal, stdio = 'inherit' }) {
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio,
      detached: process.platform !== 'win32',
      // Corepack is a .cmd shim on Windows. Only fixed, internal arguments use a shell.
      shell: process.platform === 'win32' && command === 'corepack'
    })
    let killTimer
    let spawnError
    const stopTree = (force = false) => {
      if (!child.pid) return
      if (process.platform === 'win32') {
        const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
        killer.on('error', () => child.kill())
      } else {
        try {
          process.kill(-child.pid, force ? 'SIGKILL' : 'SIGTERM')
        } catch (error) {
          if (error.code !== 'ESRCH') child.kill(force ? 'SIGKILL' : 'SIGTERM')
        }
      }
    }
    const abort = () => {
      stopTree()
      killTimer = setTimeout(() => stopTree(true), 10_000)
      killTimer.unref()
    }
    signal?.addEventListener('abort', abort, { once: true })
    child.on('error', (error) => {
      spawnError = error
    })
    child.on('close', (code, childSignal) => {
      if (signal?.aborted || spawnError || code !== 0) stopTree(true)
      clearTimeout(killTimer)
      signal?.removeEventListener('abort', abort)
      if (signal?.aborted) reject(signal.reason)
      else if (spawnError) reject(spawnError)
      else if (code !== 0) reject(new Error(`Process exited with ${childSignal ?? code}`))
      else resolve()
    })
  })
}

export async function runApiWorkflow({
  mode = 'serve',
  inspect = false,
  preparedBuild,
  signal,
  run = runCommand,
  log = console.log,
  env = process.env
} = {}) {
  if (!['serve', 'schema', 'baseline', 'build'].includes(mode)) throw new Error(`Invalid startup mode: ${mode}`)
  if (preparedBuild && mode === 'build') throw new Error('Build-only cannot consume a prepared build')
  const api = path.join(workspaceRoot, 'dist/apps/api/main.js')
  const options = { cwd: workspaceRoot, env: developmentApiEnvironment(env), signal }
  const stage = async (phase, name, command, args) => {
    signal?.throwIfAborted()
    const started = performance.now()
    const report = (status) =>
      log(
        `XPERT_DEV_PHASE ${JSON.stringify({
          phase,
          status,
          at: new Date().toISOString(),
          elapsedMs: Math.round(performance.now() - started)
        })}`
      )
    log(`[start:api] ${name}`)
    report('running')
    try {
      await run(command, args, options)
      report('completed')
    } catch (error) {
      report('failed')
      if (signal?.aborted) throw error
      const detail = phase === 'serve' ? `${name} failed` : `${name} failed; API was not started`
      throw new Error(`${detail}. ${error.message}`, { cause: error })
    }
  }
  if (preparedBuild) {
    await stage('verify_build', 'Verify prepared build', 'python3', [
      path.join(workspaceRoot, 'tools/local-environment/builds.py'),
      '--platform',
      workspaceRoot,
      '--state',
      path.resolve(preparedBuild),
      '--verify',
      'api'
    ])
  } else {
    await stage('build_libraries', 'Build libraries', 'corepack', ['pnpm', 'b:p:all'])
    await stage('build_api', 'Build API and migration assets', 'corepack', [
      'pnpm',
      'nx',
      'build',
      'api',
      '--configuration=development'
    ])
  }
  if (mode === 'build') return
  if (mode === 'baseline') {
    await stage('schema_baseline', 'Adopt verified database baseline', process.execPath, [
      api,
      '--command',
      'schema-sync',
      '--action',
      'baseline'
    ])
  }
  await stage('schema_apply', 'Apply database changes', process.execPath, [
    api,
    '--command',
    'schema-sync',
    '--action',
    'apply'
  ])
  await stage('schema_verify', 'Verify database structure', process.execPath, [
    api,
    '--command',
    'schema-sync',
    '--action',
    'verify'
  ])
  if (mode === 'serve') {
    signal?.throwIfAborted()
    log('[start:api] Database verified. Starting API.')
    await stage('serve', 'Serve API', process.execPath, [...(inspect ? ['--inspect=127.0.0.1:9229'] : []), api])
  }
}

export async function superviseApi(options = {}) {
  const log = options.log ?? console.log
  do {
    await runApiWorkflow(options)
    if (options.mode && options.mode !== 'serve') return
    options.signal?.throwIfAborted()
    // Coordinated restart exits cleanly. Failed startup/serve must remain visible,
    // while stopping this launcher must never create a replacement process.
    log('[start:api] API exited cleanly. Restarting through the schema gate.')
    await delay(250, undefined, { signal: options.signal })
  } while (true)
}

async function main() {
  const args = process.argv.slice(2)
  const preparedIndex = args.indexOf('--prepared-build')
  let preparedBuild
  if (preparedIndex >= 0) {
    preparedBuild = args[preparedIndex + 1]
    if (!preparedBuild || preparedBuild.startsWith('--')) throw new Error('--prepared-build requires a state directory')
    args.splice(preparedIndex, 2)
  }
  if (
    args.some((arg) => !['--schema-only', '--baseline', '--inspect', '--build-only'].includes(arg)) ||
    args.filter((arg) => ['--schema-only', '--baseline', '--build-only'].includes(arg)).length > 1
  ) {
    throw new Error(
      'Usage: start-api.mjs [--schema-only | --baseline | --build-only] [--inspect] [--prepared-build <state>]'
    )
  }
  const controller = new AbortController()
  const stop = (signal) => {
    process.exitCode = signal === 'SIGINT' ? 130 : 143
    controller.abort(new Error(`Stopped by ${signal}`))
  }
  const interrupt = () => stop('SIGINT')
  const terminate = () => stop('SIGTERM')
  process.on('SIGINT', interrupt)
  process.on('SIGTERM', terminate)
  try {
    await superviseApi({
      mode: args.includes('--build-only')
        ? 'build'
        : args.includes('--baseline')
          ? 'baseline'
          : args.includes('--schema-only')
            ? 'schema'
            : 'serve',
      preparedBuild,
      inspect: args.includes('--inspect'),
      signal: controller.signal
    })
  } catch (error) {
    if (!controller.signal.aborted) {
      console.error(`[start:api] ${error.message}`)
      console.error(
        '[start:api] See docs/development/database-migrations.md. BASELINE_REQUIRED needs explicit adoption; structural drift must be repaired before retrying.'
      )
      process.exitCode = 1
    }
  } finally {
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', terminate)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[start:api] ${error.message}`)
    process.exitCode = 1
  })
}

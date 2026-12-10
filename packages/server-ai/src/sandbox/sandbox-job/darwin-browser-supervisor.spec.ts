import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { LocalBrowserRuntimeInstance } from './local-browser-runtime-instance'

const macTest = process.platform === 'darwin' ? it : it.skip

macTest.each(['finish', 'timeout', 'cancel'] as const)(
    'cleans up Chromium and detached children on %s',
    async (mode) => {
        const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'xpert-browser-job-'))
        const runnerPath = path.join(workspaceRoot, 'runner.cjs')
        const pidFile = path.join(workspaceRoot, 'processes')
        await writeFile(
            runnerPath,
            `
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const browser = spawn(${JSON.stringify(require(require.resolve('playwright-core', { paths: [path.resolve('packages/sandbox-runtime')] })).chromium.executablePath())},
    ['--headless', '--disable-gpu', '--no-first-run', '--user-data-dir=' + ${JSON.stringify(path.join(workspaceRoot, 'profile'))}, 'about:blank'],
    { stdio: 'ignore' })
const child = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"], { detached: true, stdio: 'ignore' })
setTimeout(() => {
    process.kill(browser.pid, 0)
    fs.writeFileSync(${JSON.stringify(pidFile)}, JSON.stringify([process.pid, browser.pid, child.pid]))
    if (${JSON.stringify(mode)} === 'finish') process.exit(0)
}, 300)
`
        )
        const instance = new LocalBrowserRuntimeInstance({
            id: 'test',
            controlled: true,
            workspaceRoot,
            nodePath: process.execPath,
            runnerPath,
            trustedCommand: ['node', 'runner'],
            environment: { PATH: process.env.PATH, HOME: process.env.HOME },
            hardDeadlineMs: 25_000
        })
        try {
            const result = instance.execute(
                [
                    'node',
                    'runner',
                    ...['request', 'output', 'action-root', 'action-manifest'].flatMap((key) => [
                        '--' + key,
                        path.join(workspaceRoot, key)
                    ])
                ],
                { timeoutMs: mode === 'timeout' ? 6_000 : 20_000 }
            )
            let pids: number[] = []
            for (let attempt = 0; !pids.length && attempt < 100; attempt++) {
                try {
                    pids = JSON.parse(await readFile(pidFile, 'utf8'))
                } catch {
                    await delay(50)
                }
            }
            if (mode === 'cancel') instance.terminate()
            const response = await result
            if (!pids.length) throw new Error('Browser fixture did not start: ' + response.output)
            expect(pids).toHaveLength(3)
            if (mode === 'finish') expect(response.exitCode).toBe(0)
            if (mode === 'timeout') expect(response.timedOut).toBe(true)
            if (mode === 'cancel') expect(response.terminationReason).toBe('cancelled')
            expect(instance.exitProven).toBe(true)
            for (const pid of pids)
                expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }))
        } finally {
            await instance.dispose()
            await rm(workspaceRoot, { recursive: true, force: true })
        }
    },
    35_000
)

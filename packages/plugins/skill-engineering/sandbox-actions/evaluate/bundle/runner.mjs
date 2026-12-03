// Runs only inside the platform's hardened, ephemeral, no-network compute profile.
// Expected answers and release decisions are deliberately absent from this process.
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'

const argument = (key) => process.argv[process.argv.indexOf(key) + 1]
const request = JSON.parse(await readFile(argument('--request'), 'utf8'))
const { interpreter, entrypoint, input } = request.payload
const safePath = (value) =>
  typeof value === 'string' &&
  value.length <= 512 &&
  value.split('/').every((part) => part && !['.', '..', '.git'].includes(part)) &&
  !/[\\\x00-\x1f\x7f]/.test(value) &&
  !value.startsWith('/')
if (!['python3', 'node'].includes(interpreter) || !safePath(entrypoint) || typeof input !== 'string')
  throw new Error('EXPORT_INPUT_INVALID')
const bundle = JSON.parse(await readFile(join(dirname(argument('--request')), 'package.json'), 'utf8'))
if (!Array.isArray(bundle.files) || bundle.files.length > 10000) throw new Error('EXPORT_INPUT_INVALID')
const root = await mkdtemp(join(tmpdir(), 'skill-evaluation-'))
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
try {
  let total = 0
  const names = new Set()
  for (const file of bundle.files) {
    if (!safePath(file.path) || names.has(file.path)) throw new Error('EXPORT_INPUT_INVALID')
    names.add(file.path)
    const bytes = Buffer.from(file.base64, 'base64')
    total += bytes.length
    if (total > 64 * 1024 * 1024 || bytes.length !== file.size || hash(bytes) !== file.sha256)
      throw new Error('EXPORT_INPUT_INVALID')
    await mkdir(dirname(join(root, file.path)), { recursive: true })
    await writeFile(join(root, file.path), bytes, { flag: 'wx', mode: file.executable ? 0o500 : 0o400 })
  }
  if (!names.has(entrypoint)) throw new Error('EXPORT_INPUT_INVALID')
  const result = await new Promise((resolve, reject) => {
    const child = spawn(interpreter, [join(root, entrypoint)], {
      cwd: root,
      env: { PATH: process.env.PATH, HOME: root, PYTHONDONTWRITEBYTECODE: '1' },
      stdio: ['pipe', 'pipe', 'pipe']
    })
    let output = '',
      size = 0,
      stopped = false
    const timer = setTimeout(() => {
      stopped = true
      child.kill('SIGKILL')
    }, 15000)
    const collect = (chunk, stdout) => {
      size += chunk.length
      if (size > 1024 * 1024) {
        stopped = true
        child.kill('SIGKILL')
      } else if (stdout) output += chunk.toString('utf8')
    }
    child.stdout.on('data', (chunk) => collect(chunk, true))
    child.stderr.on('data', (chunk) => collect(chunk, false))
    child.stdin.on('error', () => {})
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (stopped || code !== 0) resolve({ completed: false, value: null })
      else {
        try {
          resolve({ completed: true, value: JSON.parse(output) })
        } catch {
          resolve({ completed: false, value: null })
        }
      }
    })
    child.stdin.end(input)
  })
  for (const file of bundle.files)
    if (hash(await readFile(join(root, file.path))) !== file.sha256) throw new Error('EXPORT_INPUT_INVALID')
  await mkdir(argument('--output'), { recursive: true })
  await writeFile(join(argument('--output'), 'result.json'), JSON.stringify(result))
} finally {
  await rm(root, { recursive: true, force: true })
}

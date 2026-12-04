import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ATOMIC_FILE_SCRIPT } from './atomic-file-script'

describe('atomic sandbox file publication', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'sandbox-atomic-'))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))
  const run = (script: string) =>
    spawnSync(process.execPath, ['-e', `const fs = require('node:fs');\n${ATOMIC_FILE_SCRIPT}\n${script}`], {
      cwd: root,
      encoding: 'utf8'
    })

  it('keeps the original file intact and removes temporary bytes when publication fails', () => {
    writeFileSync(join(root, 'note'), 'original')
    const result = run(
      "fs.renameSync = () => { throw new Error('publish failed'); }; atomicWrite('note', 'replacement');"
    )
    expect(result.status).not.toBe(0)
    expect(readFileSync(join(root, 'note'), 'utf8')).toBe('original')
    expect(readdirSync(root)).toEqual(['note'])
  })

  it('keeps an already-open reader on a complete generation and preserves file mode', () => {
    writeFileSync(join(root, 'note'), 'original', { mode: 0o640 })
    const result = run(
      "const fd = fs.openSync('note', 'r'); atomicWrite('note', 'replacement'); console.log(fs.readFileSync(fd, 'utf8')); fs.closeSync(fd);"
    )
    expect(result.status).toBe(0)
    expect(result.stdout.trim()).toBe('original')
    expect(readFileSync(join(root, 'note'), 'utf8')).toBe('replacement')
    expect(statSync(join(root, 'note')).mode & 0o777).toBe(0o640)
  })

  it('rejects an oversized write without changing existing content', () => {
    writeFileSync(join(root, 'note'), 'original')
    expect(run("atomicWrite('note', 'x'.repeat(32 * 1024 * 1024 + 1));").status).not.toBe(0)
    expect(readFileSync(join(root, 'note'), 'utf8')).toBe('original')
    expect(readdirSync(root)).toEqual(['note'])
  })

  const linuxIdentityTest = process.platform === 'linux' && process.getuid?.() === 0 ? it : it.skip
  linuxIdentityTest('uses the jail identity and cannot replace root-private files', () => {
    chmodSync(root, 0o777)
    writeFileSync(join(root, 'private'), 'private', { mode: 0o600 })
    const result = spawnSync(
      process.execPath,
      [
        '-e',
        `const fs = require('node:fs');\n${ATOMIC_FILE_SCRIPT}\natomicWrite('created', 'new'); atomicWrite('private', 'bad');`
      ],
      {
        cwd: root,
        uid: 10001,
        gid: 10001,
        encoding: 'utf8'
      }
    )
    expect(result.status).not.toBe(0)
    expect(statSync(join(root, 'created')).uid).toBe(10001)
    expect(readFileSync(join(root, 'private'), 'utf8')).toBe('private')
  })
})

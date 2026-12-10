import { resolveSandboxPrivateFiles } from './private-files'

describe('optional sandbox private-file adapter boundary', () => {
  function adapter() {
    return {
      preparePrivateFiles: jest.fn(),
      readPrivateFile: jest.fn(),
      writePrivateFile: jest.fn(),
      releasePrivateFiles: jest.fn()
    }
  }

  it('resolves structural adapters directly and through a sandbox wrapper without invoking them', () => {
    const files = adapter()
    expect(resolveSandboxPrivateFiles({ privateFiles: files })).toBe(files)
    expect(resolveSandboxPrivateFiles({ backend: { privateFiles: files } })).toBe(files)
    for (const operation of Object.values(files)) expect(operation).not.toHaveBeenCalled()
  })

  it('requires every private-file operation and does not fall back past an explicit backend', () => {
    const files = adapter()
    for (const method of Object.keys(files)) {
      const incomplete = Object.fromEntries(Object.entries(files).filter(([name]) => name !== method))
      expect(resolveSandboxPrivateFiles({ privateFiles: incomplete })).toBeNull()
      expect(resolveSandboxPrivateFiles({ backend: { privateFiles: incomplete }, privateFiles: files })).toBeNull()
    }
  })

  it.each([null, undefined, false, 1, 'sandbox', {}, { backend: null }, { privateFiles: {} }])(
    'leaves old and unavailable providers unsupported: %j',
    (value) => {
      expect(resolveSandboxPrivateFiles(value)).toBeNull()
    }
  )
})

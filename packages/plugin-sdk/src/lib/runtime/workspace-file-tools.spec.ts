import { AsyncLocalStorageProviderSingleton } from '@langchain/core/singletons'
import {
  workspaceFileMutationMetadata,
  workspaceFileMutationPath,
  workspaceRelativeDirectoryPathSchema,
  workspaceRelativeFilePathSchema
} from './workspace-file-tools'

describe('portable file tool inputs', () => {
  it('accepts relative discovery directories, including the workspace root and directory suffix', () => {
    for (const [input, output] of [
      ['.', '.'],
      ['./', '.'],
      ['data', 'data'],
      ['data/', 'data'],
      ['.xpert/skills/生产质量/', '.xpert/skills/生产质量']
    ])
      expect(workspaceRelativeDirectoryPathSchema.parse(input)).toBe(output)
    for (const input of [
      '',
      '/',
      '/workspace/data',
      '../data',
      'data/../other',
      './data',
      'data//',
      ' data',
      'data /',
      'C:/data',
      'data\\nested'
    ]) {
      expect(workspaceRelativeDirectoryPathSchema.safeParse(input).success).toBe(false)
    }
  })

  it('accepts named relative files and rejects ambiguous or escaping paths', () => {
    for (const path of [
      'dashboards/sales.html',
      'scripts/销售分析.py',
      'data/sales report.csv',
      '.xpert/skills/a/SKILL.md'
    ])
      expect(workspaceRelativeFilePathSchema.parse(path)).toBe(path)
    for (const path of [
      '',
      '  .html',
      '/workspace/a.html',
      '../a',
      'a/../b',
      'a//b',
      './a',
      'a/ b',
      'a /b',
      'C:/a',
      'a\\b',
      'a\0b',
      'a\nb',
      'a'.repeat(1025)
    ])
      expect(workspaceRelativeFilePathSchema.safeParse(path).success).toBe(false)
  })
  it('observes explicitly declared mutations only, using their declared path argument', () => {
    expect(workspaceFileMutationPath(workspaceFileMutationMetadata, { file_path: 'page.html' })).toBe('page.html')
    expect(workspaceFileMutationPath(undefined, { file_path: 'page.html' })).toBeUndefined()
    expect(
      workspaceFileMutationPath(
        { workspaceFileOperation: { type: 'read', pathArgument: 'path' } },
        { path: 'page.html' }
      )
    ).toBeUndefined()
    expect(workspaceFileMutationPath(workspaceFileMutationMetadata, { html: 'page.html' })).toBeUndefined()
    expect(
      workspaceFileMutationPath(
        { workspaceFileOperation: { type: 'mutation', pathArgument: 'path' }, label: 'Custom file writer' },
        { path: 'page.html' }
      )
    ).toBe('page.html')
  })
  it('uses the active backend directory to identify absolute mutation targets', () => {
    const getConfig = jest.spyOn(AsyncLocalStorageProviderSingleton, 'getRunnableConfig').mockReturnValue({
      configurable: { sandbox: { backend: { workingDirectory: '/mnt/project' }, workingDirectory: '/old' } }
    })
    try {
      expect(workspaceFileMutationPath(workspaceFileMutationMetadata, { file_path: '/mnt/project/page.html' })).toBe(
        'page.html'
      )
      for (const file_path of ['/old/page.html', '/mnt/project-other/page.html', '/mnt/project/../other/page.html']) {
        expect(workspaceFileMutationPath(workspaceFileMutationMetadata, { file_path })).toBeUndefined()
      }
    } finally {
      getConfig.mockRestore()
    }
  })
  it('ignores malformed metadata and invalid paths instead of treating them as file mutations', () => {
    for (const metadata of [
      null,
      'mutation',
      {},
      { workspaceFileOperation: null },
      { workspaceFileOperation: { type: 'mutation', pathArgument: '' } }
    ])
      expect(workspaceFileMutationPath(metadata, { file_path: 'page.html' })).toBeUndefined()
    for (const file_path of [null, [], '../page.html', '/workspace/page.html', '  .html'])
      expect(workspaceFileMutationPath(workspaceFileMutationMetadata, { file_path })).toBeUndefined()
  })
})

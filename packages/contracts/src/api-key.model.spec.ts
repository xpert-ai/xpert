import { getPrincipalResourceId } from './api-key.model'

describe('getPrincipalResourceId', () => {
  const ids = { xpertId: 'expert-1', workspaceId: 'space-1', projectId: 'project-1', conversationId: 'chat-1' }

  it.each([
    ['assistant', ids.xpertId],
    ['workspace', ids.workspaceId],
    ['project', ids.projectId],
    ['conversation', ids.conversationId]
  ] as const)('reads only the ID for %s even when other IDs are present', (kind, expected) => {
    expect(getPrincipalResourceId({ ...ids, kind })).toBe(expected)
  })

  it('rejects an unknown kind even when a familiar ID is present', () => {
    expect(() => {
      // @ts-expect-error Simulate a scope from a newer contract at runtime.
      getPrincipalResourceId({ kind: 'unknown', projectId: 'project-1' })
    }).toThrow(TypeError)
  })
})

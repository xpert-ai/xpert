import { chatAppChanges } from './chat-app-settings'

describe('Chat application access settings', () => {
  it('does not copy a stale access setting into an unrelated channel save', () => {
    const original = { public: true, publicWorkbenchOnly: false, enabled: true }
    const channels = { dingtalk: { enabled: false } }
    expect(chatAppChanges(original, { ...original, channels })).toEqual({ channels })
    expect(chatAppChanges(original, { ...original, publicWorkbenchOnly: true })).toEqual({ publicWorkbenchOnly: true })
  })

  it('supports an explicit return to public chat and an unconfigured Assistant', () => {
    expect(chatAppChanges({ publicWorkbenchOnly: true }, { publicWorkbenchOnly: false })).toEqual({
      publicWorkbenchOnly: false
    })
    expect(chatAppChanges(undefined, { public: true })).toEqual({ public: true })
    expect(chatAppChanges({ public: true }, { public: true })).toEqual({})
  })
})

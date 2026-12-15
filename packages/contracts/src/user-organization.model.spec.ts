import { hasUserOrganizationEntryGuideAutoShown, isUserOrganizationEntryGuideKey } from './user-organization.model'

describe('Bosi entry guide compatibility', () => {
  it.each(['bosi', 'clawxpert'] as const)('recognizes saved progress under %s', (key) => {
    expect(isUserOrganizationEntryGuideKey(key)).toBe(true)
    expect(
      hasUserOrganizationEntryGuideAutoShown({
        entryGuides: { [key]: { autoShownAt: '2026-07-01T00:00:00.000Z' } }
      })
    ).toBe(true)
  })

  it('keeps new users eligible and rejects unrelated guide keys', () => {
    expect(hasUserOrganizationEntryGuideAutoShown(undefined)).toBe(false)
    expect(hasUserOrganizationEntryGuideAutoShown({ entryGuides: { bosi: null } })).toBe(false)
    expect(isUserOrganizationEntryGuideKey('unknown')).toBe(false)
  })
})

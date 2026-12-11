import {
  createFeatureEntryOnboardingSteps,
  FEATURE_ENTRY_ONBOARDING_SIDEBAR_EXPAND_DELAY_MS,
  getAvailableFeatureEntryOnboardingSteps,
  getFeatureEntryOnboardingOpenDelayMs,
  getFeatureEntryOnboardingFinishText,
  hasFeatureEntryOnboardingAutoShown,
  isFeatureEntryOnboardingBlocked,
  shouldCreateBosiAfterEntryOnboarding,
  shouldExpandSidebarForEntryOnboarding,
  shouldShowFeatureEntryOnboardingForXpertCount,
  shouldAdvanceFeatureEntryOnboardingAfterScopeChange
} from './features-onboarding'
import { RequestScopeLevel } from '../@core/types'

describe('createFeatureEntryOnboardingSteps', () => {
  it('keeps the entry guide focused on the approved organization-level navigation points', () => {
    const steps = createFeatureEntryOnboardingSteps()

    expect(steps.map((step) => step.title)).toEqual([
      'XP.Chat.Bosi.EntryGuideScopeTitle',
      'XP.Chat.Bosi.EntryGuideModelProvidersTitle',
      'XP.Chat.Bosi.EntryGuideWorkspaceTitle'
    ])
    expect(steps.every((step) => step.placement === 'rightTop')).toBe(true)
  })

  it('targets the stable onboarding attributes in order', () => {
    document.body.innerHTML = `
      <button data-onboarding-target="scope-switcher"></button>
      <button data-onboarding-target="plugins-marketplace"></button>
      <button data-onboarding-target="model-providers"></button>
      <button data-onboarding-target="workspace"></button>
    `

    const targets = createFeatureEntryOnboardingSteps().map((step) => step.target?.())

    expect(targets.map((target) => target?.getAttribute('data-onboarding-target'))).toEqual([
      'scope-switcher',
      'model-providers',
      'workspace'
    ])
  })

  it('keeps the guide scope-neutral by filtering unavailable targets', () => {
    document.body.innerHTML = `
      <button data-onboarding-target="scope-switcher"></button>
      <button data-onboarding-target="workspace"></button>
    `

    expect(
      getAvailableFeatureEntryOnboardingSteps(createFeatureEntryOnboardingSteps()).map((step) => step.title)
    ).toEqual(['XP.Chat.Bosi.EntryGuideScopeTitle', 'XP.Chat.Bosi.EntryGuideWorkspaceTitle'])
  })

  it('does not show the entry guide over a dialog backdrop', () => {
    document.body.innerHTML = '<div class="cdk-dialog-container"></div>'

    expect(isFeatureEntryOnboardingBlocked()).toBe(true)
  })

  it('advances after the user switches from tenant scope to organization scope on the scope step', () => {
    const [scopeStep, modelProvidersStep] = createFeatureEntryOnboardingSteps()

    expect(
      shouldAdvanceFeatureEntryOnboardingAfterScopeChange(
        RequestScopeLevel.TENANT,
        RequestScopeLevel.ORGANIZATION,
        scopeStep
      )
    ).toBe(true)
    expect(
      shouldAdvanceFeatureEntryOnboardingAfterScopeChange(
        RequestScopeLevel.ORGANIZATION,
        RequestScopeLevel.ORGANIZATION,
        scopeStep
      )
    ).toBe(false)
    expect(
      shouldAdvanceFeatureEntryOnboardingAfterScopeChange(
        RequestScopeLevel.TENANT,
        RequestScopeLevel.ORGANIZATION,
        modelProvidersStep
      )
    ).toBe(false)
  })

  it('shows the entry guide only when the current user has no self-created xperts', () => {
    expect(shouldShowFeatureEntryOnboardingForXpertCount(0)).toBe(true)
    expect(shouldShowFeatureEntryOnboardingForXpertCount(1)).toBe(false)
    expect(shouldShowFeatureEntryOnboardingForXpertCount(null)).toBe(false)
  })

  it('shows the entry guide when the current user manually requests it', () => {
    expect(shouldShowFeatureEntryOnboardingForXpertCount(1, true)).toBe(true)
    expect(shouldShowFeatureEntryOnboardingForXpertCount(null, true)).toBe(true)
  })

  it('treats a persisted Bosi entry guide timestamp as already auto shown', () => {
    expect(hasFeatureEntryOnboardingAutoShown(null)).toBe(false)
    expect(hasFeatureEntryOnboardingAutoShown({})).toBe(false)
    expect(
      hasFeatureEntryOnboardingAutoShown({
        entryGuides: {
          bosi: {
            autoShownAt: '2026-07-02T00:00:00.000Z'
          }
        }
      })
    ).toBe(true)
  })

  it('reuses the legacy entry guide completion without rewriting saved preferences', () => {
    const preferences = {
      entryGuides: { clawxpert: { autoShownAt: '2026-07-02T00:00:00.000Z' } }
    }
    const saved = JSON.stringify(preferences)

    expect(hasFeatureEntryOnboardingAutoShown(preferences)).toBe(true)
    expect(JSON.stringify(preferences)).toBe(saved)
  })

  it('starts the Bosi creation flow only when the current user has no self-created xperts', () => {
    expect(shouldCreateBosiAfterEntryOnboarding(0)).toBe(true)
    expect(shouldCreateBosiAfterEntryOnboarding(1)).toBe(false)
    expect(shouldCreateBosiAfterEntryOnboarding(null)).toBe(false)
  })

  it('does not start Bosi creation when creation is unavailable', () => {
    expect(shouldCreateBosiAfterEntryOnboarding(0, false)).toBe(false)
    expect(getFeatureEntryOnboardingFinishText(0, false)).toBe('XP.ACTIONS.Done')
  })

  it('uses the setup action only when the account still needs a Bosi', () => {
    expect(getFeatureEntryOnboardingFinishText(0)).toBe('XP.Chat.Bosi.EntryGuideCreate')
    expect(getFeatureEntryOnboardingFinishText(0, true)).toBe('XP.Chat.Bosi.EntryGuideCreate')
    expect(getFeatureEntryOnboardingFinishText(1)).toBe('XP.ACTIONS.Done')
  })

  it('expands the sidebar only while the entry guide is visible', () => {
    expect(shouldExpandSidebarForEntryOnboarding(true, true)).toBe(false)
    expect(shouldExpandSidebarForEntryOnboarding(true, false)).toBe(true)
    expect(shouldExpandSidebarForEntryOnboarding(false, true)).toBe(false)
  })

  it('waits for collapsed sidebar expansion before showing the entry guide highlight', () => {
    expect(getFeatureEntryOnboardingOpenDelayMs(true)).toBe(FEATURE_ENTRY_ONBOARDING_SIDEBAR_EXPAND_DELAY_MS)
    expect(getFeatureEntryOnboardingOpenDelayMs(false)).toBe(0)
  })
})

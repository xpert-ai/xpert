import {
  createFeatureEntryOnboardingSteps,
  FEATURE_ENTRY_ONBOARDING_SIDEBAR_EXPAND_DELAY_MS,
  getAvailableFeatureEntryOnboardingSteps,
  getFeatureEntryOnboardingOpenDelayMs,
  isFeatureEntryOnboardingBlocked,
  shouldExpandSidebarForEntryOnboarding,
  shouldAdvanceFeatureEntryOnboardingAfterScopeChange
} from './features-onboarding'
import { RequestScopeLevel } from '../@core/types'

describe('createFeatureEntryOnboardingSteps', () => {
  it('keeps the entry guide focused on the approved organization-level navigation points', () => {
    const steps = createFeatureEntryOnboardingSteps()

    expect(steps.map((step) => step.title)).toEqual([
      'XP.Chat.Bosi.EntryGuideScopeTitle',
      'XP.EntryOnboarding.MenuBosiTitle',
      'XP.Chat.Bosi.EntryGuideModelProvidersTitle',
      'XP.Chat.Bosi.EntryGuideWorkspaceTitle',
      'XP.EntryOnboarding.MenuAccountTitle'
    ])
    expect(steps.every((step) => step.placement === 'rightTop')).toBe(true)
  })

  it('targets the stable onboarding attributes in order', () => {
    document.body.innerHTML = `
      <button data-onboarding-target="scope-switcher"></button>
      <button data-onboarding-target="bosi"></button>
      <button data-onboarding-target="account"></button>
      <button data-onboarding-target="model-providers"></button>
      <button data-onboarding-target="workspace"></button>
    `

    const targets = createFeatureEntryOnboardingSteps().map((step) => step.target?.())

    expect(targets.map((target) => target?.getAttribute('data-onboarding-target'))).toEqual([
      'scope-switcher',
      'bosi',
      'model-providers',
      'workspace',
      'account'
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

  it('ignores targets inside unavailable ancestors', () => {
    document.body.innerHTML =
      '<div hidden><button data-onboarding-target="workspace"></button></div><div inert><button data-onboarding-target="model-providers"></button></div><button data-onboarding-target="account"></button>'
    expect(
      getAvailableFeatureEntryOnboardingSteps(createFeatureEntryOnboardingSteps()).map((step) => step.key)
    ).toEqual(['account'])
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

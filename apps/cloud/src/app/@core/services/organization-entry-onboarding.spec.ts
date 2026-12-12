import type { IOrganization, OrganizationOnboardingContext } from '@xpert-ai/contracts'
import {
  deferredOrganizationEntryTasks,
  entryOnboardingReturnUrl,
  nextOrganizationEntryTask
} from './organization-entry-onboarding'

function context(): OrganizationOnboardingContext {
  return {
    organization: { id: 'organization' } as IOrganization,
    enabled: true,
    canManageApplications: true,
    canCreateBosi: true,
    bosiState: 'not_started',
    applications: { status: 'not_started', revision: 0, selectedApplications: [], currentApplication: null },
    personal: {
      revision: 0,
      applicationsDeferred: false,
      bosi: { step: 'intro', capabilities: [], modelId: null, deferred: false },
      menu: { status: 'not_started', currentStep: null, deferred: false }
    }
  }
}

describe('organization entry task ordering', () => {
  it('sequences menu learning, organization applications and personal Bosi independently', () => {
    const state = context()
    expect(nextOrganizationEntryTask(state)).toBe('menu')
    state.personal.menu.status = 'completed'
    expect(nextOrganizationEntryTask(state)).toBe('applications')
    state.applications.status = 'completed'
    expect(nextOrganizationEntryTask(state)).toBe('bosi')
    state.bosiState = 'completed'
    expect(nextOrganizationEntryTask(state)).toBeNull()
  })
  it('skips organization provisioning for members and respects separate Bosi access', () => {
    const state = context()
    state.canManageApplications = false
    state.applications = null
    expect(nextOrganizationEntryTask(state)).toBe('menu')
    state.personal.menu.status = 'completed'
    expect(nextOrganizationEntryTask(state)).toBe('bosi')
    state.canCreateBosi = false
    expect(nextOrganizationEntryTask(state)).toBeNull()
  })
  it('does not bypass a blocked or disabled existing Bosi by creating another', () => {
    const state = context()
    state.applications.status = 'completed'
    state.bosiState = 'unavailable'
    expect(nextOrganizationEntryTask(state)).toBe('menu')
    state.personal.menu.status = 'completed'
    expect(nextOrganizationEntryTask(state)).toBeNull()
    state.bosiState = 'in_progress'
    expect(nextOrganizationEntryTask(state)).toBe('bosi')
  })
  it('continues later tasks after a personal deferral without completing earlier tasks', () => {
    const state = context()
    state.personal.menu.deferred = true
    expect(nextOrganizationEntryTask(state)).toBe('applications')
    state.personal.applicationsDeferred = true
    expect(nextOrganizationEntryTask(state)).toBe('bosi')
    state.personal.bosi.deferred = true
    expect(nextOrganizationEntryTask(state)).toBeNull()
    expect(deferredOrganizationEntryTasks(state)).toEqual(['menu', 'applications', 'bosi'])
    expect(state.applications.status).toBe('not_started')
    expect(state.personal.menu.status).toBe('not_started')
  })
  it('resumes unfinished menu learning before saved application and Bosi drafts', () => {
    const state = context()
    state.personal.menu = { status: 'in_progress', currentStep: 'workspace', deferred: false }
    state.applications.status = 'in_progress'
    state.personal.bosi = { step: 'capabilities', modelId: 'saved-model', capabilities: [], deferred: false }
    expect(nextOrganizationEntryTask(state)).toBe('menu')
    state.personal.menu.status = 'completed'
    expect(nextOrganizationEntryTask(state)).toBe('applications')
    state.applications.status = 'completed'
    expect(nextOrganizationEntryTask(state)).toBe('bosi')
    expect(state.personal.bosi.modelId).toBe('saved-model')
  })
  it('does not interrupt managed delivery or prompt a disabled personal feature', () => {
    const state = context()
    state.applications.status = 'completed'
    expect(nextOrganizationEntryTask(state, false)).toBe('menu')
    state.enabled = false
    expect(nextOrganizationEntryTask(state)).toBeNull()
    expect(deferredOrganizationEntryTasks(state)).toEqual([])
  })
  it('does not re-prompt completed work when the catalog changes', () => {
    const state = context()
    state.applications = { status: 'completed', revision: 4, selectedApplications: [], currentApplication: null }
    state.bosiState = 'completed'
    state.personal.menu.status = 'completed'
    expect(nextOrganizationEntryTask(state)).toBeNull()
  })
  it.each([
    'https://example.com',
    '//example.com',
    '/\\example.com',
    '/onboarding/apps',
    '/organization/setup?task=applications',
    '/auth/login',
    null
  ])('rejects external or recursive return destinations: %s', (value) => {
    expect(entryOnboardingReturnUrl(value)).toBe('/chat')
  })
  it('preserves an internal deep link', () => {
    expect(entryOnboardingReturnUrl('/explore/app?name=example')).toBe('/explore/app?name=example')
  })
})

import type { DeferEntryOnboardingTask, OrganizationOnboardingContext } from '@xpert-ai/contracts'

/** Select one task at a time. Personal deferrals never complete the shared organization task. */
export function nextOrganizationEntryTask(
  context: OrganizationOnboardingContext | null,
  bosiEnabled = true
): DeferEntryOnboardingTask | null {
  if (!context?.enabled) return null
  if (context.personal.menu.status !== 'completed' && !context.personal.menu.deferred) return 'menu'
  if (
    context.canManageApplications &&
    context.applications?.status !== 'completed' &&
    !context.personal.applicationsDeferred
  )
    return 'applications'
  if (
    bosiEnabled &&
    context.canCreateBosi &&
    ['not_started', 'in_progress'].includes(context.bosiState) &&
    !context.personal.bosi.deferred
  )
    return 'bosi'
  return null
}

export function deferredOrganizationEntryTasks(context: OrganizationOnboardingContext | null, bosiEnabled = true) {
  const tasks: DeferEntryOnboardingTask[] = []
  if (!context?.enabled) return tasks
  if (context.personal.menu.status !== 'completed' && context.personal.menu.deferred) tasks.push('menu')
  if (
    context.canManageApplications &&
    context.applications?.status !== 'completed' &&
    context.personal.applicationsDeferred
  )
    tasks.push('applications')
  if (
    bosiEnabled &&
    context.canCreateBosi &&
    ['not_started', 'in_progress'].includes(context.bosiState) &&
    context.personal.bosi.deferred
  )
    tasks.push('bosi')
  return tasks
}

/** Return only to an internal application route, never to a login/setup loop or external URL. */
export function entryOnboardingReturnUrl(value: string | null | undefined) {
  if (!value || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f]/.test(value)) return '/chat'
  const path = value.split(/[?#]/)[0]
  if (/^\/(?:auth|onboarding|organization\/setup)(?:\/|$)/.test(path)) return '/chat'
  return value
}

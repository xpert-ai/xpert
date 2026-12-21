import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

describe('Cloud application initialization boundary', () => {
  const root = join(__dirname, '../..')
  const source = (path: string) => readFileSync(join(root, path), 'utf8')
  it.each([
    ['features/organization-entry/organization-applications-page.component.ts', 'organization'],
    ['onboarding/apps/setup-applications.component.ts', 'system'],
    ['features/explore/app-detail/app-detail.component.html', 'single']
  ])('mounts the shared remote view for %s', (file, mode) => {
    const template = source(file)
    expect(template).toMatch(/<xp-application-management-host\b/)
    expect(template).toContain('mode="' + mode + '"')
    expect(template).not.toMatch(/xp-app-setup-|xp-setup-applications|\.initialize\(/)
  })
  it('leaves initialization submissions to the remote view', () => {
    const client = source('@core/services/plugin-application.service.ts')
    expect(client).not.toMatch(/\binitialize(?:WithSharing)?\s*\(|\/initialize\b|\/role-sharing\b/)
    for (const path of [
      '@shared/applications/app-setup-state.ts',
      '@shared/applications/app-setup-form.component.ts',
      '@shared/applications/setup-applications.component.ts',
      '@core/services/setup-application-coordinator.service.ts',
      '@core/services/setup-applications.service.ts',
      '@core/services/setup-application-flow.service.ts'
    ]) {
      expect(existsSync(join(root, path))).toBe(false)
    }
  })
})

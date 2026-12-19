// Initialize the installer's own i18next instance so child failures retain exit codes and diagnostics.
import i18next from 'i18next'
import { installOrganizationPlugins as install } from '../../packages/server/src/plugin/organization-plugin.store.ts'

const initialized = i18next.init({ lng: 'en', resources: {} })

export async function installOrganizationPlugins(...args) {
  await initialized
  return install(...args)
}

// The native menu and React dialog must explain the same action before the
// user chooses between downloading the installer and updating in place.
export function migrationPrompt(state, t) {
  if (!state?.macMigration) return null
  const manual = state.status === 'manual' || state.operation === 'manual'
  if (!manual && state.status !== 'available' && state.operation !== 'download') return null
  return {
    title: t('Switch to Apple silicon'),
    detail: manual
      ? t('Bosi is using Rosetta. Download the Apple silicon DMG, quit Bosi, then replace Bosi in Applications.')
      : t('Bosi is using Rosetta. Update to the native Apple silicon version of Bosi {{version}}.', {
          version: state.version
        }),
    button: manual ? t('Download DMG') : t('Download')
  }
}

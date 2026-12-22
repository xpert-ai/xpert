const { migrationPrompt } = require('./migration.mjs')

function createUpdateMenuAction({ updates, t, showMessageBox }) {
  let pending
  const run = async () => {
    const state = await updates.check({ manual: true })
    const ready = state.status === 'downloaded' || (state.status === 'error' && state.operation === 'install')
    const available = state.status === 'available' || (state.status === 'error' && state.operation === 'download')
    const migration = migrationPrompt(state, t)
    const messages = {
      disabled: t('Updates are not available in this build.'),
      idle: t('Bosi is up to date.'),
      available: t('Bosi {{version}} is available.', { version: state.version }),
      downloading: t('Downloading update: {{percent}}%', { percent: Math.floor(state.percent) }),
      downloaded: t('Update ready to install'),
      installing: t('Installing update…'),
      error:
        state.operation === 'manual'
          ? t('Could not open the installer link. Please retry.')
          : t(
              state.operation === 'install'
                ? 'Could not install the update. Please retry.'
                : state.operation === 'download'
                  ? 'Could not download the update. Check your connection and retry.'
                  : 'Could not check for updates. Check your connection and retry.'
            )
    }
    const action = ready ? t('Install and restart') : (migration?.button ?? (available ? t('Download') : null))
    const { response } = await showMessageBox({
      type: state.status === 'error' ? 'error' : 'info',
      title: t('Desktop update'),
      message: state.status === 'error' ? messages.error : (migration?.title ?? messages[state.status]),
      detail:
        migration?.detail ??
        (ready
          ? t(
              'Bosi {{version}} is ready. Save your work before restarting. The app will quit, install the update, and reopen.',
              { version: state.version }
            )
          : t('Current version: {{version}}', { version: state.currentVersion })),
      buttons: [t('Close'), ...(action ? [action] : [])],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    })
    if (response === 1) {
      if (ready) await updates.install()
      else if (available || migration) await updates.download()
    }
  }
  return () => {
    if (!pending)
      pending = run().finally(() => {
        pending = undefined
      })
    return pending
  }
}

module.exports = { createUpdateMenuAction }

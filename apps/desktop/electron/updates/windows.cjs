// macOS updates close windows before before-quit. Suspend overlays first so
// main-window close callbacks and activity refreshes cannot recreate them.
function createUpdateWindows({ overlays, showWindow }) {
  let suspended = false
  let disposed = false
  let recovery
  return {
    get suspended() {
      return suspended
    },
    suspend() {
      if (disposed) return
      clearImmediate(recovery)
      recovery = undefined
      suspended = true
      for (const overlay of overlays) overlay?.suspend(true)
    },
    recover() {
      if (disposed || !suspended || recovery) return
      // Native errors may arrive inside CloseAllWindows. Reopen after it unwinds.
      recovery = setImmediate(() => {
        recovery = undefined
        suspended = false
        for (const overlay of overlays) overlay?.suspend(false)
        showWindow()
      })
    },
    dispose() {
      disposed = true
      clearImmediate(recovery)
      recovery = undefined
    }
  }
}
module.exports = { createUpdateWindows }

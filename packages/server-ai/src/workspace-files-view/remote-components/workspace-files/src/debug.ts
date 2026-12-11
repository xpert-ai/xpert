let enabled = false
export function configureFilesDebug(value: boolean) {
    enabled = value
}
export function filesDebug(event: 'connected' | 'context-cleared' | 'loaded') {
    if (enabled) console.debug('[workspace-files]', event)
}

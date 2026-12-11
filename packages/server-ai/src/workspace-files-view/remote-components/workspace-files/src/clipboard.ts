/** Opaque-origin frames cannot rely on the async Clipboard API. Preserve the user's current selection. */
export async function copyText(text: string) {
    if (navigator.clipboard) {
        try {
            await navigator.clipboard.writeText(text)
            return
        } catch {
            /* Try the gesture-bound copy below. */
        }
    }
    const active = document.activeElement
    const input = document.createElement('textarea')
    input.value = text
    input.style.cssText = 'position:fixed;left:-10000px;top:0'
    document.body.append(input)
    input.select()
    const copied = document.execCommand('copy')
    input.remove()
    if (active instanceof HTMLElement) active.focus()
    if (!copied) throw new Error('Could not copy')
}

/** Jobs require descendant-exit evidence; an ordinary process-group exit is insufficient. */
export function localSupervisionFailure(
    platform: NodeJS.Platform = process.platform,
    browser = false
): string | undefined {
    if (platform !== 'linux' && !(platform === 'darwin' && browser))
        return `Local Sandbox Jobs cannot confirm descendant exit on ${platform}; use a healthy Linux Runtime Provider with execution control.`
    return undefined
}

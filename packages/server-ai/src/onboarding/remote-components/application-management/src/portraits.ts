declare const __APPLICATION_PORTRAITS__: string[]
const presets = __APPLICATION_PORTRAITS__

export function portrait(id: string, index: number) {
    let seed = 0
    for (const char of id) seed = (Math.imul(seed, 31) + char.charCodeAt(0)) >>> 0
    // Plugin and app names often have the same suffix. Mix the high bits before indexing.
    seed = (seed ^ (seed >>> 16) ^ (seed >>> 8)) >>> 0
    return presets[(seed + index) % presets.length]
}

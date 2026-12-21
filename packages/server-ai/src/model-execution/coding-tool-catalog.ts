import type { CodingToolCatalogItem, ModelExecutionPolicy } from '@xpert-ai/contracts'
import type { CliModelProfile, CliModelProfiles } from '@xpert-ai/plugin-sdk'
import { supportsCliVersion } from '../shared/cli-version-compatibility'
import { codingToolBrand } from '../shared/coding-tools/branding'

const icons = new Map<string, string>()

function presentation(id: string) {
    const brand = codingToolBrand({ toolId: id })
    if (!brand) return { displayName: id }
    let iconDataUrl = icons.get(id)
    if (!iconDataUrl) {
        // Some bundled icons wrap a single PNG. Avoid applying base64 encoding twice.
        const png =
            /^<svg[^>]*><image[^>]* href="data:image\/png;base64,([a-zA-Z0-9+/]+=*)"(?:\s*\/>|><\/image>)<\/svg>$/.exec(
                brand.svg
            )?.[1]
        const bytes = png ? Buffer.from(png, 'base64') : Buffer.from(brand.svg)
        if (bytes.length <= 32 * 1024) {
            iconDataUrl = 'data:image/' + (png ? 'png' : 'svg+xml') + ';base64,' + bytes.toString('base64')
            icons.set(id, iconDataUrl)
        }
    }
    return { displayName: brand.name, ...(iconDataUrl ? { iconDataUrl } : {}) }
}

export function codingToolProtocols(profile: CliModelProfile | undefined, version: string) {
    return {
        // A native adapter may support interactive login without a structured login protocol.
        nativeLoginSupported: supportsCliVersion(profile?.native?.versions, version),
        backgroundSupported: supportsCliVersion(profile?.background?.versions, version)
    }
}

/** Preserve policy order and project only public facts, never executable paths or adapter objects. */
export function projectCodingTools(
    policy: Pick<ModelExecutionPolicy, 'tools'>,
    profiles: CliModelProfiles
): readonly CodingToolCatalogItem[] {
    return policy.tools.map(({ id, version }) => {
        const profile = profiles.get(id)
        return {
            id,
            version,
            ...presentation(id),
            profileKnown: !!profile,
            ...codingToolProtocols(profile, version)
        }
    })
}

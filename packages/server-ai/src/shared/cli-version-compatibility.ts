import { Range, valid } from 'semver'

/** Compatibility never selects, installs or authorizes a different concrete CLI version. */
export function supportsCliVersion(requirements: readonly string[] | undefined, version: string): boolean {
    if (!requirements?.length || !valid(version)) return false
    try {
        const ranges = requirements.map((requirement) => {
            if (!requirement.trim()) throw new Error('Empty CLI compatibility declaration')
            // Actual admission retains SemVer's default explicit-prerelease rule.
            return new Range(requirement)
        })
        return ranges.some((range) => range.test(version))
    } catch {
        return false
    }
}

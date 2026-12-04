import { Range, valid } from 'semver'

/** Compatibility never selects, installs or authorizes a different concrete CLI version. */
export function supportsCliVersion(requirements: readonly string[] | undefined, version: string): boolean {
    if (!requirements?.length || !valid(version)) return false
    try {
        const ranges = requirements.map((requirement) => {
            if (!requirement.trim()) throw new Error('Empty CLI compatibility declaration')
            // Check each OR branch before normalization can remove redundant alternatives.
            // The two modes preserve explicit zero bounds (0.0.0 and 0.0.0-0) differently.
            const bounded = requirement.split('||').every((alternative) =>
                [false, true].some((includePrerelease) =>
                    new Range(alternative, { includePrerelease }).set.every((comparators) => {
                        const exact = comparators.some((item) => item.value && item.operator === '')
                        return (
                            exact ||
                            (comparators.some((item) => item.operator === '>' || item.operator === '>=') &&
                                comparators.some((item) => item.operator === '<' || item.operator === '<='))
                        )
                    })
                )
            )
            if (!bounded) throw new Error('Unbounded CLI compatibility declaration')
            // Actual admission retains SemVer's default explicit-prerelease rule.
            return new Range(requirement)
        })
        return ranges.some((range) => range.test(version))
    } catch {
        return false
    }
}

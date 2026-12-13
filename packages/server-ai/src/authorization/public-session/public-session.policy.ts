import { SecretTokenBindingType } from '@xpert-ai/contracts'

// Preserve the stored audience and Redis keys across mixed-version deployments.
// Both bindings become PUBLIC before request authorization. The caller never chooses the audience.
export const publicSessionPolicies = {
    assistant: {
        binding: SecretTokenBindingType.PUBLIC_XPERT,
        organizationRequired: false,
        ipBucket: 'ip',
        lifetime: (requested: unknown) => {
            const seconds = typeof requested === 'number' || typeof requested === 'string' ? Number(requested) : NaN
            return Number.isFinite(seconds) && seconds >= 1 ? Math.min(Math.floor(seconds), 3600) : 600
        }
    },
    project: {
        binding: SecretTokenBindingType.PUBLIC,
        organizationRequired: true,
        ipBucket: 'project-ip',
        lifetime: () => 600
    }
} as const

export type PublicSessionKind = keyof typeof publicSessionPolicies

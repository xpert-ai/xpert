import { SetMetadata } from '@nestjs/common'

/** Metadata used by the View capability strategy explorer. */
export const VIEW_CAPABILITY_STRATEGY = Symbol('VIEW_CAPABILITY_STRATEGY')

/**
 * Declares the capability produced by a View strategy.
 *
 * The decorator is platform-internal. SDK capability keys remain the source of
 * the public contract, while Nest providers own the host-side binding policy.
 */
export function ViewCapabilityStrategy(capability: string): ClassDecorator {
    if (!/^platform(?:\.[a-z0-9_-]+)+$/.test(capability)) {
        throw new Error(`Invalid View capability '${capability}'`)
    }
    return SetMetadata(VIEW_CAPABILITY_STRATEGY, capability)
}

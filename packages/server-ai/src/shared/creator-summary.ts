import type { IUser } from '@xpert-ai/contracts'

/** Public attribution, independent of current ownership and permissions. */
export function creatorSummary(user?: Pick<IUser, 'id' | 'firstName' | 'lastName' | 'username' | 'imageUrl'> | null) {
    if (!user) return null
    return {
        id: user.id,
        name: [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || user.username || null,
        imageUrl: user.imageUrl || null
    }
}

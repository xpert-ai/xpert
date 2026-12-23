import { z } from 'zod/v3'
export const user = z
    .object({
        id: z.string(),
        firstName: z.string().nullish(),
        lastName: z.string().nullish(),
        username: z.string().nullish(),
        email: z.string().nullish()
    })
    .transform(({ id, firstName, lastName, username, email }) => ({
        id,
        label: [[firstName, lastName].filter(Boolean).join(' ') || username, email].filter(Boolean).join(' · ') || id
    }))
export const group = z.object({ id: z.string(), name: z.string() }).transform(({ id, name }) => ({ id, label: name }))
export type Recipient = z.output<typeof user>
export type Selection = { users: Recipient[]; groups: Recipient[] }

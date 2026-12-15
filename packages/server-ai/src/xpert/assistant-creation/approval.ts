import { interrupt } from '@langchain/langgraph'
import { z } from 'zod'
import type { HITLRequest } from '../../xpert-middleware/human-in-the-loop.middleware'
import { installationHash } from '../../plugin-resource/template-installation/template-installation-source'
import type { Origin } from './actor'

const decision = z.object({ decisions: z.tuple([z.object({ type: z.literal('approve') }).strict()]) })

/**
 * Return a preview when the digest is missing or stale. On resume, recompute it from the
 * caller, action and arguments before accepting the human decision.
 * @returns A preview or rejection to return to the caller, or undefined when the write may proceed.
 */
export async function review(origin: Origin, name: string, args: { [key: string]: unknown }, expected?: string) {
    const digest = installationHash({ origin, name, args })
    if (expected !== digest) return { outcome: 'review-required', reviewDigest: digest, preview: args }
    const request: HITLRequest = {
        actionRequests: [
            {
                name,
                args: { ...args, digest },
                description: 'Review the workspace, target and changes before approving.'
            }
        ],
        reviewConfigs: [{ actionName: name, allowedDecisions: ['approve', 'reject'] }]
    }
    const answer: unknown = await interrupt(request)
    if (!decision.safeParse(answer).success) return { outcome: 'rejected' }
}

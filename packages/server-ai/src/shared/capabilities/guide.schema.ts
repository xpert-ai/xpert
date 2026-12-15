import { z } from 'zod'
import type { AssistantCapabilityGuide } from '@xpert-ai/contracts'

// The server localizes provider copy. The remote view accepts only the resulting plain text.
export function capabilityGuideSchema(localize: (value: unknown) => unknown = (value) => value) {
    const text = z.preprocess(localize, z.string().trim().min(1))
    const example = z.object({ prompt: text, result: text }).transform(({ prompt, result }) => ({ prompt, result }))
    const related = z
        .object({ key: z.string().trim().min(1), hint: text })
        .transform(({ key, hint }) => ({ key, hint }))
    return z
        .object({
            category: z.enum(['project', 'development', 'conversation', 'resources']).optional().catch(undefined),
            examples: z.array(example).optional().catch(undefined),
            usageNotes: text.optional().catch(undefined),
            relatedCapabilities: z.array(related).optional().catch(undefined)
        })
        .transform(({ category, examples, usageNotes, relatedCapabilities }): AssistantCapabilityGuide | undefined => {
            if (!category && !examples?.length && !usageNotes && !relatedCapabilities?.length) return undefined
            return {
                ...(category && { category }),
                ...(examples?.length && { examples }),
                ...(usageNotes && { usageNotes }),
                ...(relatedCapabilities?.length && { relatedCapabilities })
            }
        })
        .optional()
        .catch(undefined)
}

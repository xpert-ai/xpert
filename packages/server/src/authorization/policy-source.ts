import { ServiceUnavailableException } from '@nestjs/common'
import { z } from 'zod/v3'

const id = z
	.string()
	.min(1)
	.refine((value) => value.trim() === value)
const scope = z
	.object({
		tenantId: id,
		organizationId: id.nullable(),
		resourceKind: id,
		resourceId: id
	})
	.strict()

export type PolicyScope = Readonly<z.infer<typeof scope>>

const policySet = scope.extend({
	rules: z.array(
		z
			.object({
				action: id,
				effect: z.enum(['allow', 'deny']),
				role: id.optional(),
				subjectId: id.optional()
			})
			.strict()
	)
})

export type PolicySet = z.infer<typeof policySet>

/** A configured source supplies a complete, scoped set of data-only restrictions. */
export abstract class PolicySource {
	abstract load(scope: PolicyScope): Promise<unknown>
}

/** Source data never selects an evaluator, supplies permissions or relaxes domain checks. */
export async function scopedRules(source: PolicySource, expected: PolicyScope) {
	let value: unknown
	try {
		value = await source.load(expected)
	} catch (cause) {
		throw new ServiceUnavailableException(undefined, { cause })
	}
	const parsed = policySet.safeParse(value)
	if (!parsed.success) return undefined
	const { tenantId, organizationId, resourceKind, resourceId, rules } = parsed.data
	if (
		tenantId !== expected.tenantId ||
		organizationId !== expected.organizationId ||
		resourceKind !== expected.resourceKind ||
		resourceId !== expected.resourceId
	)
		return undefined
	return rules
}

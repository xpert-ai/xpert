import { BadRequestException } from '@nestjs/common'
import { z } from 'zod'
import type { XpertExtensionViewManifest, XpertViewActionDefinition } from '@xpert-ai/contracts'

const viewAccess = z.object({ publicVisitor: z.enum(['allow', 'deny']).optional() }).strict()
const identifier = z
	.string()
	.max(160)
	.regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/)
const actionAccess = viewAccess
	.extend({
		resource: z
			.object({
				kind: z.literal('publishedDocument'),
				idField: identifier,
				sourceProvider: identifier,
				modelKey: identifier
			})
			.strict()
			.optional()
	})
	.strict()
	.refine((access) => !access.resource || access.publicVisitor === 'allow')

export function normalizeViewAccess(input: unknown): XpertExtensionViewManifest['access'] {
	const result = viewAccess.optional().safeParse(input)
	if (!result.success) throw new BadRequestException()
	return result.data
}

export function normalizeActionAccess(input: unknown): XpertViewActionDefinition['access'] {
	const result = actionAccess.optional().safeParse(input)
	if (!result.success) throw new BadRequestException()
	if (!result.data) return undefined
	const { publicVisitor, resource } = result.data
	if (!resource) return { publicVisitor }
	const { kind, idField, sourceProvider, modelKey } = resource
	return { publicVisitor, resource: { kind, idField, sourceProvider, modelKey } }
}

export function isPublicPluginRead(action: XpertViewActionDefinition) {
	return (
		action.access?.publicVisitor === 'allow' &&
		identifier.safeParse(action.key).success &&
		action.actionType === 'invoke' &&
		action.requiredHostAccess === 'read' &&
		(action.transport ?? 'json') === 'json'
	)
}

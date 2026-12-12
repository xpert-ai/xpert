import { BadRequestException } from '@nestjs/common'
import { z } from 'zod'
import type { XpertExtensionViewManifest } from '@xpert-ai/contracts'

const viewAccessSchema = z
	.object({ publicVisitor: z.literal('deny').optional() })
	.strict()
	.optional()

export function normalizeViewAccess(input: unknown): XpertExtensionViewManifest['access'] {
	const result = viewAccessSchema.safeParse(input)
	if (!result.success) throw new BadRequestException()
	return result.data
}

import { BadRequestException, Body } from '@nestjs/common'
import { z } from 'zod/v3'
import { ZodValidationPipe } from '../shared/pipes/zod-validation.pipe'

const schema = z
	.object({
		name: z.string().trim().min(1).max(100).optional(),
		validUntil: z
			.string()
			.datetime({ offset: true })
			.transform((value) => new Date(value))
			.optional()
	})
	.strict()
	.default({})

export type ApiKeyOptions = z.output<typeof schema>
export const ApiKeyBody = () => Body(new ZodValidationPipe(schema, () => new BadRequestException()))

import type { Permissions, RuntimePermission } from '@xpert-ai/plugin-sdk'
import { z } from 'zod/v3'

const runtimePermissions = z
	.array(
		z
			.object({
				type: z.literal('runtime'),
				capability: z.string().regex(/^platform(?:\.[\w-]+)+$/),
				operations: z.array(z.string().regex(/^[a-zA-Z]\w*(?:\.[a-zA-Z]\w*)?$/)).readonly(),
				assistantProjects: z.literal(true).optional(),
				projectDirectory: z.literal(true).optional(),
				resourceType: z.string().trim().min(1).optional()
			})
			.strict()
			.readonly()
	)
	.refine((items) => new Set(items.map((item) => item.capability)).size === items.length)
	.readonly()

/** Freeze before register(). Only omission and existing system-only declarations use legacy APIs. */
export function snapshotRuntimePermissions(permissions?: Permissions): readonly RuntimePermission[] | undefined {
	if (permissions === undefined) return undefined
	if (!Array.isArray(permissions)) throw new TypeError('Invalid plugin permissions')
	const runtime = permissions.filter((item) => {
		if (!item || typeof item.type !== 'string' || !item.type.trim())
			throw new TypeError('Invalid plugin permission')
		if (item.type === 'runtime') return true
		if ('capability' in item && (item.type !== 'llm' || String(item.capability).startsWith('platform.')))
			throw new TypeError('Invalid runtime permission type')
		return false
	})
	if (permissions.length && !runtime.length) return undefined
	return runtimePermissions.parse(runtime) as readonly RuntimePermission[]
}

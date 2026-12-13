import { BadRequestException } from '@nestjs/common'
import { normalizeViewAccess } from './view-access.schema'
import { normalizeManifest } from './view-extension.utils'

describe('View access declaration boundary', () => {
	it.each([undefined, {}, { publicVisitor: 'deny' }])('accepts the approved declaration: %j', (input) => {
		expect(normalizeViewAccess(input)).toEqual(input)
	})
	it.each([
		null,
		[],
		false,
		'deny',
		{ publicVisitor: 'allow' },
		{ publicVisitor: false },
		{ publicVisitor: null },
		{ publicVisitor: 'deny', bypass: true }
	])('rejects invalid declarations instead of silently dropping restrictions: %j', (input) => {
		expect(() => normalizeViewAccess(input)).toThrow(BadRequestException)
	})
	it('preserves the access declaration when normalizing provider manifests', () => {
		const result = normalizeManifest(
			{
				key: 'knowledge',
				hostType: 'agent',
				slot: 'main',
				title: { en_US: 'Knowledge' },
				source: { provider: 'knowledge' },
				view: { type: 'raw_json' },
				dataSource: { mode: 'platform' },
				access: { publicVisitor: 'deny' }
			},
			'knowledge',
			{
				tenantId: 'tenant',
				userId: 'visitor',
				hostType: 'agent',
				hostId: 'assistant',
				slots: [{ key: 'main', mode: 'sections' }]
			},
			'main'
		)
		expect(result.access).toEqual({ publicVisitor: 'deny' })
	})
})

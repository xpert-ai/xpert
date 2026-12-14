import { BadRequestException } from '@nestjs/common'
import { isPublicPluginRead, normalizeActionAccess, normalizeViewAccess } from './view-access.schema'
import { normalizeManifest } from './view-extension.utils'

describe('View access declaration boundary', () => {
	it.each([undefined, {}, { publicVisitor: 'deny' }, { publicVisitor: 'allow' }])(
		'accepts the approved declaration: %j',
		(input) => {
			expect(normalizeViewAccess(input)).toEqual(input)
		}
	)
	it.each([
		null,
		[],
		false,
		'deny',
		{ publicVisitor: 'open' },
		{ publicVisitor: false },
		{ publicVisitor: null },
		{ publicVisitor: 'deny', bypass: true }
	])('rejects invalid declarations instead of silently dropping restrictions: %j', (input) => {
		expect(() => normalizeViewAccess(input)).toThrow(BadRequestException)
	})
	it('accepts only complete resource bindings on eligible actions', () => {
		const resource = { kind: 'publishedDocument', idField: 'pageId', sourceProvider: 'example', modelKey: 'text' }
		const access = { publicVisitor: 'allow', resource }
		expect(normalizeActionAccess(access)).toEqual(access)
		expect(normalizeActionAccess({ publicVisitor: 'deny' })).toEqual({ publicVisitor: 'deny' })
		for (const invalid of [
			null,
			{ resource },
			{ ...access, publicVisitor: 'deny' },
			{ ...access, other: true },
			...[{ kind: 'draft' }, { idField: '*' }, { modelKey: '' }, { revisionId: 'past' }].map((change) => ({
				...access,
				resource: { ...resource, ...change }
			}))
		])
			expect(() => normalizeActionAccess(invalid)).toThrow(BadRequestException)
		expect(() => normalizeViewAccess(access)).toThrow(BadRequestException)
	})
	it('requires an explicit grant, a scoped action key and a JSON read invocation', () => {
		const read = {
			key: 'item.preview',
			label: { en_US: 'Preview' },
			actionType: 'invoke',
			access: { publicVisitor: 'allow' },
			requiredHostAccess: 'read'
		} as const
		expect(isPublicPluginRead(read)).toBe(true)
		for (const change of [
			{ access: undefined },
			{ access: { publicVisitor: 'deny' } },
			{ key: 'x:y' },
			{ requiredHostAccess: undefined },
			{ requiredHostAccess: 'edit' },
			{ transport: 'file' }
		] as const)
			expect(isPublicPluginRead({ ...read, ...change })).toBe(false)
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
				access: { publicVisitor: 'deny' },
				actions: [
					{
						key: 'preview',
						actionType: 'invoke',
						label: { en_US: 'Preview' },
						access: { publicVisitor: 'deny' }
					}
				]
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
		expect(result.actions?.[0].access).toEqual({ publicVisitor: 'deny' })
	})
})

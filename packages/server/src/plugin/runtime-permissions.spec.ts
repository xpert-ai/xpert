import { snapshotRuntimePermissions } from './runtime-permissions'

const grant = { type: 'runtime' as const, capability: 'platform.documents', operations: ['catalog.list'] }
describe('plugin runtime permissions', () => {
	it('preserves legacy business access for omitted or system-only permissions', () => {
		expect(snapshotRuntimePermissions()).toBeUndefined()
		expect(snapshotRuntimePermissions([{ type: 'user', operations: ['read'] }])).toBeUndefined()
		expect(snapshotRuntimePermissions([{ type: 'llm', capability: 'text' }])).toBeUndefined()
	})
	it('does not turn an explicit empty declaration into a legacy grant', () => {
		expect(snapshotRuntimePermissions([])).toEqual([])
		const empty = { ...grant, operations: [] }
		expect(snapshotRuntimePermissions([empty])).toEqual([empty])
	})
	it('rejects malformed and duplicate runtime entries before registration', () => {
		for (const invalid of [
			null,
			{},
			[null],
			[{}],
			[{ ...grant, type: 'runtim' }],
			[{ ...grant, type: 'llm' }],
			[grant, grant],
			[{ ...grant, capability: '*' }],
			[{ ...grant, operations: undefined }],
			[{ ...grant, operations: ['*'] }],
			[{ ...grant, actionKey: 'save' }]
		])
			expect(() => snapshotRuntimePermissions(invalid as never)).toThrow()
	})
	it('takes an immutable copy of just the runtime entries alongside existing permissions', () => {
		const entry = { ...grant, operations: [...grant.operations] }
		const snapshot = snapshotRuntimePermissions([{ type: 'speech_to_text', operations: ['transcribe'] }, entry])
		entry.operations.push('publish')
		entry.capability = 'platform.other'
		expect(snapshot).toEqual([grant])
		expect(Object.isFrozen(snapshot)).toBe(true)
		expect(Object.isFrozen(snapshot?.[0])).toBe(true)
		expect(Object.isFrozen(snapshot?.[0].operations)).toBe(true)
	})
})

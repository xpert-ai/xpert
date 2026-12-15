import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import {
	AuthorizationModule,
	AuthorizationService,
	type AuthorizationInput,
	PolicySource,
	type PolicyScope,
	type PolicySet,
	ResourcePolicy,
	type ResourceAccessPolicy
} from './index'

// A non-HTTP resource with no dependency on any specific client-secret binding.
@ResourcePolicy('report')
class ReportPolicy implements ResourceAccessPolicy {
	resolve({ resource, action }: AuthorizationInput) {
		if (!('id' in resource) || !['report.read', 'report.export'].includes(action)) return
		return { resourceId: resource.id, role: 'reader' }
	}
}

const target = {
	subject: { id: 'user', tenantId: 'tenant' },
	resource: { kind: 'report', id: 'report-a' },
	context: { organizationId: 'org' }
}
const read = { ...target, action: 'report.read' } as const
const scope: PolicyScope = { tenantId: 'tenant', organizationId: 'org', resourceKind: 'report', resourceId: 'report-a' }
const allowRead = { effect: 'allow', action: 'report.read', role: 'reader' } as const

it('supports a code-only policy, denies unknown resources and actions, and enforces assertions', async () => {
	const app = await Test.createTestingModule({ imports: [AuthorizationModule.forRoot([ReportPolicy])] }).compile()
	try {
		const service = app.get(AuthorizationService)
		await expect(service.assertAllowed(read)).resolves.toMatchObject({ allowed: true, role: 'reader' })
		await expect(service.assertAllowed({ ...read, action: 'report.delete' })).rejects.toThrow(ForbiddenException)
		for (const change of [
			{ resource: { kind: 'other', id: 'report-a' } },
			{ subject: { ...target.subject, isActive: false } },
			{ subject: { ...target.subject, tenantId: '' } },
			{ subject: { ...target.subject, id: '' } }
		])
			expect(await service.authorize({ ...read, ...change })).toEqual({ allowed: false })
	} finally {
		await app.close()
	}
})

describe('scoped data policy source', () => {
	class TestSource extends PolicySource {
		load = jest.fn<Promise<unknown>, [PolicyScope]>()
	}
	let app: TestingModule
	let service: AuthorizationService
	let source: TestSource
	beforeAll(async () => {
		app = await Test.createTestingModule({
			imports: [AuthorizationModule.forRoot([ReportPolicy], { source: TestSource })]
		}).compile()
		service = app.get(AuthorizationService)
		source = app.get<TestSource>(PolicySource)
	})
	afterAll(async () => app.close())
	beforeEach(() => source.load.mockReset())

	it('loads once per batch, observes changes on the next call and gives explicit denials priority', async () => {
		const data: PolicySet = {
			...scope,
			rules: [
				allowRead,
				{ action: 'report.export', effect: 'allow' },
				{ action: 'report.export', effect: 'deny', subjectId: 'user' },
				{ action: 'report.read', effect: 'deny', subjectId: 'other' },
				{ action: 'report.delete', effect: 'allow' }
			]
		}
		source.load.mockResolvedValueOnce(data).mockResolvedValueOnce({ ...scope, rules: [] })
		expect(
			await service.evaluateMany({
				...target,
				actions: ['report.read', 'report.read', 'report.export', 'report.delete']
			})
		).toEqual({ 'report.read': true, 'report.export': false, 'report.delete': false })
		expect(source.load).toHaveBeenCalledTimes(1)
		expect(source.load).toHaveBeenCalledWith(scope)
		await expect(service.assertAllowed(read)).rejects.toThrow(ForbiddenException)
		expect(source.load).toHaveBeenCalledTimes(2)
	})

	it.each([
		{ tenantId: 'other' },
		{ organizationId: null },
		{ organizationId: 'other' },
		{ resourceKind: 'other' },
		{ resourceId: 'report-b' },
		{ resourceId: ' report-a' },
		{ rules: [] },
		{ rules: [{ ...allowRead, role: 'editor' }] },
		{ rules: [{ ...allowRead, subjectId: 'other' }] },
		{ rules: [{ ...allowRead, permission: 'unrelated' }] },
		{ rules: [allowRead, { action: 'report.read', effect: 'unknown' }] }
	])('rejects mismatched, missing or invalid grants %#', async (invalid) => {
		source.load.mockResolvedValueOnce({ ...scope, rules: [allowRead], ...invalid })
		expect(await service.authorize(read)).toEqual({ allowed: false })
	})

	it('never consults source data for an operation outside domain authority', async () => {
		await expect(service.assertAllowed({ ...read, action: 'report.delete' })).rejects.toThrow(ForbiddenException)
		expect(source.load).not.toHaveBeenCalled()
	})
	it('never falls back to code-only access during a source outage', async () => {
		source.load.mockRejectedValueOnce(new Error('storage offline'))
		await expect(service.authorize(read)).rejects.toThrow(ServiceUnavailableException)
	})
})

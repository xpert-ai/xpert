import { randomUUID } from 'node:crypto'
import {
	captureExecutionDelegation,
	executionDelegationSchema,
	restoreExecutionDelegation
} from './execution-delegation'

describe('API key delegation in managed jobs', () => {
	const tenantId = randomUUID()
	const organizationId = randomUUID()
	const userId = randomUUID()
	const key = { id: randomUUID(), tenantId, organizationId, userId }
	const resourceScope = { kind: 'knowledgebase', knowledgebaseId: randomUUID() } as const
	const actor = { id: userId, tenantId }
	const captured = captureExecutionDelegation(
		{
			...actor,
			principalType: 'api_key',
			apiKeyUserId: userId,
			resourceScope,
			apiKey: { ...key, token: 'private-credential', resourceScope }
		},
		tenantId,
		organizationId
	)

	it('persists the binding once without a credential and restores it on the actor', () => {
		expect(captured.apiKey).toEqual(key)
		expect(JSON.stringify(captured)).not.toContain('private-credential')
		expect(executionDelegationSchema.parse(JSON.parse(JSON.stringify(captured)))).toEqual(captured)
		expect(restoreExecutionDelegation(actor, captured, tenantId, organizationId)).toMatchObject({
			...actor,
			resourceScope,
			apiKeyUserId: userId,
			apiKey: { ...key, resourceScope }
		})
	})

	it('rejects legacy fields, damaged scopes and inconsistent user bindings', () => {
		expect(
			executionDelegationSchema.safeParse({
				...captured,
				apiKey: { ...key, type: 'knowledgebase', entityId: resourceScope.knowledgebaseId }
			}).success
		).toBe(false)
		expect(
			executionDelegationSchema.safeParse({
				...captured,
				resourceScope: { kind: 'knowledgebase', knowledgebaseId: '' }
			}).success
		).toBe(false)
		expect(() =>
			restoreExecutionDelegation(actor, { ...captured, apiKeyUserId: randomUUID() }, tenantId, organizationId)
		).toThrow('Invalid execution credential')
	})
})

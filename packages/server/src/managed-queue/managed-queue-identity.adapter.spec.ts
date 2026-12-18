import { UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ResolveExecutionIdentityCommand } from '../user/execution-identity/resolve-execution-identity.command'
import { queueIdentityFixture } from './managed-queue-identity.test-fixture'
import type { ManagedQueueEnvelope } from './constants'

function job(): ManagedQueueEnvelope {
	return {
		tenantId: 'tenant',
		organizationId: 'org',
		userId: 'actor',
		actor: { type: 'user', userId: 'actor', tenantId: 'tenant', organizationId: 'org' },
		pluginName: 'p',
		queueName: 'q',
		jobName: 'j',
		payload: {},
		enqueuedAt: new Date().toISOString()
	}
}

it('uses the resolved identity for each delivery and rechecks membership before retry', async () => {
	const f = queueIdentityFixture(undefined, true)
	const task = jest.fn(async (id: string | null) => {
		expect(id).toBe('actor')
		expect(RequestContext.currentUserId()).toBe(id)
		expect(RequestContext.currentApiPrincipal()).toBeNull()
		expect(RequestContext.getOrganizationId()).toBe('org')
	})
	const delivery = f.adapter.run(job(), task)
	await Promise.resolve()
	expect(f.commands.execute).not.toHaveBeenCalled()
	f.readiness.onApplicationBootstrap()
	await delivery
	expect(f.users.load).not.toHaveBeenCalled()
	expect(f.commands.execute).toHaveBeenCalledWith(
		new ResolveExecutionIdentityCommand({
			userId: 'actor',
			tenantId: 'tenant',
			organizationId: 'org',
			kind: 'user'
		})
	)
	f.commands.execute.mockRejectedValueOnce(new Error('membership revoked'))
	await expect(f.adapter.run(job(), task)).rejects.toThrow('membership revoked')
	expect(task).toHaveBeenCalledTimes(1)
})

it('does not convert technical actors into humans and rejects inactive actors', async () => {
	const user = { id: 'actor', tenantId: 'tenant', type: UserType.COMMUNICATION, isActive: true }
	const f = queueIdentityFixture(async () => user)
	const envelope = job()
	envelope.actor.type = 'service'
	const run = () => f.adapter.run(envelope, async () => RequestContext.currentUser())
	await expect(run()).resolves.toBe(user)
	expect(f.commands.execute).not.toHaveBeenCalled()
	user.isActive = false
	await expect(run()).rejects.toThrow()
})

it('isolates maintenance jobs from the enclosing user and restores it on return', async () => {
	const { adapter } = queueIdentityFixture()
	await adapter.run(job(), async () => {
		await adapter.run({ ...job(), actor: undefined, userId: null }, async (id) => {
			expect(id).toBeNull()
			expect(RequestContext.currentUser()).toBeFalsy()
		})
		expect(RequestContext.currentUserId()).toBe('actor')
	})
})

it('rejects pre-split credentials before resolving any user', async () => {
	const { adapter, users } = queueIdentityFixture()
	const task = jest.fn()
	const stale = { ...job(), actor: undefined, principal: { id: 'actor' } }
	await expect(adapter.run(stale, task)).rejects.toThrow('Unsupported managed queue principal')
	expect(users.load).not.toHaveBeenCalled()
	expect(task).not.toHaveBeenCalled()
})

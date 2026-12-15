import { UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { isInteractiveRequestInitiator } from '../core/context/request-initiator'
import { queueIdentityFixture } from './managed-queue-identity.test-fixture'
import { ManagedQueueProcessor } from './managed-queue.processor'

function fixture(actorType: 'user' | 'service' = 'service') {
	const initiator = { tenantId: 'tenant', organizationId: 'org', userId: 'human', authenticationType: 'user' }
	const actor = { tenantId: 'tenant', organizationId: 'org', userId: 'executor', type: actorType }
	const handle = jest.fn(async () => {
		expect(RequestContext.currentUserId()).toBe('executor')
		expect(RequestContext.currentInitiator()).toEqual(initiator)
		expect(isInteractiveRequestInitiator(RequestContext.currentInitiator())).toBe(false)
	})
	const { adapter, commands, users } = queueIdentityFixture(async (id, tenantId) => ({
		id,
		tenantId,
		type: actorType === 'service' && id === 'executor' ? UserType.COMMUNICATION : UserType.USER
	}))
	const processor = new ManagedQueueProcessor({ resolve: () => handle } as never, adapter, null, null)
	const data = {
		pluginName: 'plugin',
		queueName: 'queue',
		jobName: 'test',
		tenantId: 'tenant',
		organizationId: 'org',
		actor,
		initiator,
		payload: { initiator: { userId: 'untrusted' } }
	}
	return {
		commands,
		users,
		handle,
		run: (source: object = initiator) =>
			processor.process({ id: 'job', data: { ...data, initiator: source } } as never)
	}
}
it('resolves both actors again on retry and never grants a background task live request privileges', async () => {
	const { commands, users, handle, run } = fixture()
	await run()
	expect(commands.execute).toHaveBeenCalledWith(
		expect.objectContaining({
			actor: { userId: 'human', tenantId: 'tenant', organizationId: 'org', kind: 'user' }
		})
	)
	commands.execute.mockRejectedValueOnce(new Error('Revoked'))
	await expect(run()).rejects.toThrow('Revoked')
	expect(users.load).toHaveBeenCalledTimes(4)
	expect(handle).toHaveBeenCalledTimes(1)
	expect(RequestContext.currentInitiator()).toBeNull()
})
it('keeps the queued initiator when restoring a different ordinary execution identity', async () => {
	const { commands, handle, run } = fixture('user')
	await run()
	expect(commands.execute.mock.calls.map(([command]) => command.actor.userId)).toEqual(['executor', 'human'])
	expect(handle).toHaveBeenCalledTimes(1)
	expect(RequestContext.currentInitiator()).toBeNull()
})
it('rejects a foreign initiator or credential data before calling a job handler', async () => {
	const { handle, run } = fixture()
	const origin = { userId: 'u', tenantId: 'other', organizationId: null, authenticationType: 'user' }
	await expect(run(origin)).rejects.toThrow('tenant')
	await expect(run({ ...origin, tenantId: 'tenant', token: 'forbidden' })).rejects.toThrow()
	expect(handle).not.toHaveBeenCalled()
})

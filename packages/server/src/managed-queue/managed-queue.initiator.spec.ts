import { UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { isInteractiveRequestInitiator } from '../core/context/request-initiator'
import { ManagedQueueProcessor } from './managed-queue.processor'

function fixture() {
	const initiator = { tenantId: 'tenant', organizationId: 'org', userId: 'human', authenticationType: 'user' }
	const actor = { tenantId: 'tenant', organizationId: 'org', userId: 'executor', type: 'service' }
	const handle = jest.fn(async () => {
		expect(RequestContext.currentUserId()).toBe('executor')
		expect(RequestContext.currentInitiator()).toEqual(initiator)
		expect(isInteractiveRequestInitiator(RequestContext.currentInitiator())).toBe(false)
	})
	const resolve = jest.fn(async (id: string) => ({
		id,
		tenantId: 'tenant',
		type: id === 'executor' ? UserType.COMMUNICATION : UserType.USER
	}))
	const processor = new ManagedQueueProcessor({ resolve: () => handle } as never, { resolve } as never, null, null)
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
		resolve,
		handle,
		run: (source: object = initiator) =>
			processor.process({ id: 'job', data: { ...data, initiator: source } } as never)
	}
}
it('resolves both actors again on retry and never grants a background task live request privileges', async () => {
	const { resolve, handle, run } = fixture()
	await run()
	expect(resolve).toHaveBeenCalledWith('human', 'tenant', 'org')
	resolve
		.mockResolvedValueOnce({ id: 'executor', tenantId: 'tenant', type: UserType.COMMUNICATION })
		.mockRejectedValueOnce(new Error('Revoked'))
	await expect(run()).rejects.toThrow('Revoked')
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

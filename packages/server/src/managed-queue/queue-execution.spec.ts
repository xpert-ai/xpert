import { SecretTokenBindingType, type TClientSecretGrantSource, UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ExecutionContextReadyService } from '../user/execution-identity/execution-context-lifecycle.module'
import { ManagedQueueIdentityAdapter } from './managed-queue-identity.adapter'
import { AssertUserXpertGrantQuery } from '../secret-token/assert-user-xpert-grant.query'
import { withTaskControl } from '../task-control/task-control.context'
import { ManagedQueueProcessor } from './managed-queue.processor'
import { ManagedQueueService } from './managed-queue.service'
import { parseControlledEnvelope } from './managed-queue-envelope'
import type { ManagedQueueEnvelope } from './constants'

afterEach(() => {
	jest.restoreAllMocks()
	jest.useRealTimers()
})

async function fixture(
	controlled = true,
	binding = SecretTokenBindingType.USER_XPERT,
	source: TClientSecretGrantSource = { kind: 'assistant' }
) {
	jest.useFakeTimers({ now: 0 })
	const user = { tenantId: 'e77c0d0b-ee3c-4a5d-a5de-600ec5312bc9', id: 'user', type: UserType.USER }
	jest.spyOn(RequestContext, 'currentUser').mockReturnValue(user as never)
	jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue({
		...user,
		principalType: 'client_secret',
		requestedUserId: user.id,
		requestedOrganizationId: '0dfb3f27-07cb-4ca2-9544-373c119ad982',
		clientSecretBindingType: binding,
		clientSecretExpiresAt: new Date(600_000),
		clientSecretId: 'session',
		resourceScope: { kind: 'assistant', xpertId: 'assistant' },
		grantSource: source
	} as never)
	const add = jest.fn().mockResolvedValue({ id: 'job' })
	const queue = { add } as never
	const service = new ManagedQueueService(queue, queue, undefined as never, queue, queue, undefined as never)
	const enqueue = () =>
		service.enqueue({
			tenantId: user.tenantId,
			organizationId: '0dfb3f27-07cb-4ca2-9544-373c119ad982',
			pluginName: 'plugin',
			queueName: 'queue',
			jobName: 'run',
			payload: { executionGrant: source }
		})
	// Simulate the original 10-minute session expiring while the graph is still running.
	jest.setSystemTime(900_000)
	if (controlled) await withTaskControl({ version: 2, targetId: 'control' }, enqueue, () => 'execution')
	else await enqueue()
	jest.restoreAllMocks()
	const data: ManagedQueueEnvelope = JSON.parse(JSON.stringify(add.mock.calls[0][1]))
	const handler = jest.fn()
	const checkGrant = jest.fn(async (query: AssertUserXpertGrantQuery) => {
		expect(query).toBeInstanceOf(AssertUserXpertGrantQuery)
		expect(RequestContext.currentApiPrincipal()).toMatchObject({
			grantSource: source,
			resourceScope: { kind: 'assistant', xpertId: 'assistant' },
			clientSecretExpiresAt: new Date(600_000)
		})
	})
	const readiness = new ExecutionContextReadyService()
	readiness.onApplicationBootstrap()
	const load = jest.fn(async () => user)
	const identities = new ManagedQueueIdentityAdapter(
		{ load } as never,
		{ execute: async () => ({ user }) } as never,
		readiness,
		{ execute: checkGrant } as never
	)
	const processor = new ManagedQueueProcessor(
		{ resolve: () => handler } as never,
		identities,
		undefined as never,
		undefined as never
	)
	return { data, handler, load, checkGrant, process: () => processor.process({ data, id: 'job' } as never) }
}

it.each<TClientSecretGrantSource>([
	{ kind: 'assistant' },
	{ kind: 'project', projectId: 'project' },
	{ kind: 'conversation', conversationId: 'chat', requesterXpertId: 'requester' }
])('rechecks the original $kind grant after expiry and rejects revocation on retry', async (source) => {
	const f = await fixture(true, SecretTokenBindingType.USER_XPERT, source)
	await f.process()
	expect(f.checkGrant).toHaveBeenCalledTimes(1)
	f.checkGrant.mockRejectedValueOnce(Error('revoked'))
	await expect(f.process()).rejects.toThrow('revoked')
	expect(f.handler).toHaveBeenCalledTimes(1)
	expect(f.load).toHaveBeenCalledTimes(2)
})

it('does not grant an exception to a payload claiming a background origin', async () => {
	const f = await fixture(false)
	await expect(f.process()).rejects.toThrow('delegation expired')
	expect(f.handler).not.toHaveBeenCalled()
})

it.each([
	SecretTokenBindingType.PUBLIC_XPERT,
	SecretTokenBindingType.ENTERPRISE_XPERT,
	SecretTokenBindingType.USER_CONVERSATION,
	SecretTokenBindingType.API_KEY
])('keeps expiry for %s', async (binding) => {
	const f = await fixture(true, binding)
	await expect(f.process()).rejects.toThrow('delegation expired')
	expect(f.handler).not.toHaveBeenCalled()
})

it('rejects a different acting user before checking the grant', async () => {
	const f = await fixture()
	f.data.delegation!.requestedUserId = 'other'
	await expect(f.process()).rejects.toThrow('Invalid execution delegation')
	expect(f.checkGrant).not.toHaveBeenCalled()
	expect(f.handler).not.toHaveBeenCalled()
})

it('preserves the authorization source in controlled deliveries', async () => {
	const f = await fixture(true, SecretTokenBindingType.USER_XPERT, { kind: 'project', projectId: 'project' })
	const parsed = parseControlledEnvelope({
		...f.data,
		controlProtocol: 3,
		controlContract: 'test/operation',
		control: { version: 2, targetId: '682ac6cf-c558-4f13-951f-a5eee71fdc02' }
	})
	expect(parsed.delegation?.executionGrant).toEqual({ kind: 'project', projectId: 'project' })
})

it('rejects a grant copied onto another credential binding', async () => {
	const f = await fixture()
	f.data.delegation!.clientSecretBindingType = SecretTokenBindingType.PUBLIC_XPERT
	await expect(f.process()).rejects.toThrow('Invalid execution delegation')
	expect(f.checkGrant).not.toHaveBeenCalled()
	expect(f.handler).not.toHaveBeenCalled()
})

it('does not extend a legacy delegation with no trusted source', async () => {
	const f = await fixture()
	delete f.data.delegation!.executionGrant
	await expect(f.process()).rejects.toThrow('delegation expired')
	expect(f.handler).not.toHaveBeenCalled()
})

it('revalidates interactive Project access without extending its lifetime', async () => {
	const f = await fixture(false, SecretTokenBindingType.USER_XPERT, { kind: 'project', projectId: 'project' })
	expect(f.data.delegation?.executionGrant).toBeUndefined()
	jest.setSystemTime(500_000)
	await f.process()
	f.checkGrant.mockRejectedValueOnce(new Error('revoked'))
	await expect(f.process()).rejects.toThrow('revoked')
	jest.setSystemTime(600_000)
	await expect(f.process()).rejects.toThrow('delegation expired')
	expect(f.checkGrant).toHaveBeenCalledTimes(2)
	expect(f.handler).toHaveBeenCalledTimes(1)
})

it('never downgrades an incomplete delegation to an ordinary user', async () => {
	const f = await fixture()
	delete f.data.delegation
	await expect(f.process()).rejects.toThrow('requires a delegation')
	expect(f.handler).not.toHaveBeenCalled()
})

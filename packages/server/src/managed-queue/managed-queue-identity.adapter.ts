// Delegated users retain their credential audience; technical actors never become
// ordinary human identities. Actorless maintenance jobs grant no user authority.
import { Injectable } from '@nestjs/common'
import type { ManagedQueueEnvelope } from './constants'
import { runWithPlatformRequestTask } from '../core/context/platform-request-context'
import { bindQueuedInitiator, queuedInitiatorSchema } from '../core/context/request-initiator'
import { authorizeExecutionDelegation, restoreExecutionDelegation } from '../secret-token/execution-delegation'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { UserType, type IUser } from '@xpert-ai/contracts'
import { ExecutionUserLoader } from '../user/execution-identity/execution-user-loader'
import {
	executionIdentityError,
	runWithExecutionIdentity,
	type ResolvedExecutionIdentity
} from '../user/execution-identity/execution-identity'
import { ResolveExecutionIdentityCommand } from '../user/execution-identity/resolve-execution-identity.command'
import { ExecutionContextReadyService } from '../user/execution-identity/execution-context-lifecycle.module'

@Injectable()
export class ManagedQueueIdentityAdapter {
	constructor(
		private readonly users: ExecutionUserLoader,
		private readonly commands: CommandBus,
		private readonly readiness: ExecutionContextReadyService,
		private readonly queries: QueryBus
	) {}

	async run<T>(envelope: ManagedQueueEnvelope, task: (userId: string | null) => Promise<T>): Promise<T> {
		const { actor, principal: legacy } = envelope
		const tenantId = envelope.tenantId ?? undefined
		const organizationId = envelope.organizationId ?? undefined
		if (actor && (!tenantId || actor.tenantId !== tenantId))
			throw new Error('Managed queue actor tenant does not match the job envelope')
		if (actor && (actor.organizationId ?? null) !== (organizationId ?? null))
			throw new Error('Managed queue actor organization does not match the job envelope')
		if (envelope.delegation && (!actor || actor.type === 'user'))
			throw new Error('Invalid managed queue delegation actor')
		if (actor?.type === 'delegated_user' && !envelope.delegation)
			throw new Error('Managed queue delegated actor requires a delegation')
		if (envelope.delegation?.executionGrant && actor?.type !== 'delegated_user')
			throw new Error('Managed queue execution grant requires a delegated actor')

		// Legacy principals have no trusted execution grant. Keep the original credential expiry.
		const delegation = actor
			? envelope.delegation
			: legacy && { ...legacy, executionGrant: undefined, grantSource: undefined }
		const userId = actor ? actor.userId : legacy ? legacy.id : envelope.userId
		if (actor && !userId) throw executionIdentityError()
		const resolved = userId
			? await this.resolveActor(userId, tenantId, organizationId, actor?.type === 'user')
			: undefined
		const user = resolved?.user
		const origin = envelope.initiator && queuedInitiatorSchema.parse(envelope.initiator)
		if (origin) {
			if (!actor || !user || !origin.userId || origin.tenantId !== tenantId)
				throw new Error('Managed queue initiator does not match the job tenant')
			// A separate initiator must still have access to the original scope on every delivery.
			if (origin.userId !== user.id || origin.organizationId !== (organizationId ?? null))
				await this.resolveActor(origin.userId, tenantId, origin.organizationId ?? undefined)
		}

		const principal = delegation
			? restoreExecutionDelegation(user ?? {}, delegation, tenantId, organizationId)
			: undefined
		const request = {
			user: principal ?? user,
			headers: {
				...(tenantId ? { 'tenant-id': tenantId } : {}),
				...(organizationId ? { 'organization-id': organizationId } : {}),
				'x-scope-level': organizationId ? 'organization' : 'tenant'
			}
		}
		// Isolate the delivery from any ambient request before the ordinary identity runner inherits its origin.
		return runWithPlatformRequestTask(request, async () => {
			if (origin) bindQueuedInitiator(origin)
			if (principal) await authorizeExecutionDelegation(this.queries, principal)
			else if (resolved?.identity)
				return runWithExecutionIdentity(resolved.identity, () => task(resolved.user.id))
			return task(request.user?.id ?? null)
		})
	}

	private async resolveActor(
		userId: string,
		tenantId: string | undefined,
		organizationId: string | undefined,
		ordinaryUser = false
	): Promise<{ user: IUser; identity?: ResolvedExecutionIdentity }> {
		if (!tenantId) throw executionIdentityError()
		await this.readiness.waitUntilReady()
		// Older envelopes and technical credentials may represent either kind of account.
		if (!ordinaryUser) {
			const loaded = await this.users.load(userId, tenantId)
			if (!loaded || loaded.id !== userId || loaded.tenantId !== tenantId || loaded.isActive === false)
				throw executionIdentityError()
			if (loaded.type === UserType.COMMUNICATION) return { user: loaded }
			if (loaded.type !== UserType.USER) throw executionIdentityError()
		}
		const identity = await this.commands.execute(
			new ResolveExecutionIdentityCommand({ tenantId, organizationId, userId, kind: 'user' })
		)
		return { identity, user: identity.user }
	}
}

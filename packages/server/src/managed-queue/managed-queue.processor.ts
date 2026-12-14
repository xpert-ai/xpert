import { getConfig } from '@xpert-ai/server-config'
import { TaskControlRunner, TaskControlStore } from '../task-control'
import { runControlledJob } from './controlled-job'
import { parseControlledEnvelope } from './managed-queue.service'
import { MANAGED_QUEUE_CONTROLLED_NAME, MANAGED_QUEUE_CONTROLLED_BROWSER_NAME } from './constants'
import { controlAdmissionUnavailable } from '../task-control/control-schema'
import { resourceScopeFromApiKey } from '../api-key/api-key-principal'
import { Processor, WorkerHost } from '@nestjs/bullmq'
import { Injectable, Logger } from '@nestjs/common'
import { clientSecretGrantSourceSchema, type IApiKey, type IApiPrincipal, type IUser } from '@xpert-ai/contracts'
import { runWithRequestContext } from '@xpert-ai/plugin-sdk'
import type { ManagedQueueExecutionPool, ManagedQueueJob, ManagedQueueJobContext } from '@xpert-ai/plugin-sdk'
import type { Job } from 'bullmq'
import { DelayedError } from 'bullmq'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { runWithRequestContext as runWithLegacyRequestContext } from '../core/context/request-context.middleware'
import { ManagedQueueIdentityAdapter } from './managed-queue-identity.adapter'
import { MANAGED_QUEUE_PHYSICAL_QUEUE_NAME, MANAGED_QUEUE_SANDBOX_BROWSER_QUEUE_NAME } from './constants'
import type {
	ManagedQueueActorSnapshot,
	ManagedQueueDelegationSnapshot,
	ManagedQueueEnvelope,
	ManagedQueuePrincipalSnapshot
} from './constants'
import { ManagedQueueHandlerRegistryService } from './managed-queue-handler-registry.service'

export const MANAGED_QUEUE_WORKER_CONCURRENCY = getConfig().managedQueueOptions?.concurrency ?? 10
const MANAGED_QUEUE_DELEGATED_API_KEY_TOKEN = '[managed-queue-delegation]'

@Injectable()
@Processor(MANAGED_QUEUE_PHYSICAL_QUEUE_NAME, {
	concurrency: MANAGED_QUEUE_WORKER_CONCURRENCY,
	autorun: managedQueuePoolAutorun('default')
})
export class ManagedQueueProcessor extends WorkerHost {
	private readonly logger = new Logger(ManagedQueueProcessor.name)

	constructor(
		private readonly registry: ManagedQueueHandlerRegistryService,
		private readonly identities: ManagedQueueIdentityAdapter,
		private readonly controls: TaskControlStore,
		private readonly controlRunner: TaskControlRunner
	) {
		super()
	}

	async process(job: Job<ManagedQueueEnvelope>): Promise<void> {
		return this.processForPool(job, 'default')
	}

	protected async processForPool(
		job: Job<ManagedQueueEnvelope>,
		executionPool: ManagedQueueExecutionPool
	): Promise<void> {
		const envelope = job.data
		if ((envelope.executionPool ?? 'default') !== executionPool) {
			throw new Error(`Managed queue job ${job.id} was delivered to the wrong execution pool`)
		}
		const handler = this.registry.resolve({
			pluginName: envelope.pluginName,
			queueName: envelope.queueName,
			jobName: envelope.jobName,
			scopeKey: envelope.scopeKey,
			controlContract: envelope.controlContract
		})
		if (envelope.controlProtocol === 3 && (!envelope.control || !envelope.controlContract))
			throw controlAdmissionUnavailable('protocol')
		if (envelope.controlProtocol === 3 && !handler) {
			await job.moveToDelayed(Date.now() + 5000, job.token)
			throw new DelayedError()
		}
		if (!handler) {
			throw new Error(
				`No managed queue handler registered for ${envelope.pluginName}/${envelope.queueName}/${envelope.jobName}`
			)
		}

		const managedJob: ManagedQueueJob = {
			id: String(job.id),
			name: envelope.jobName,
			data: envelope.payload,
			attemptsMade: job.attemptsMade,
			opts: job.opts as Record<string, unknown>,
			updateData: async (payload) => {
				await job.updateData({ ...job.data, payload })
				managedJob.data = payload
			}
		}
		const jobContext: ManagedQueueJobContext = {
			pluginName: envelope.pluginName,
			queueName: envelope.queueName,
			jobName: envelope.jobName,
			scopeKey: envelope.scopeKey ?? null,
			tenantId: envelope.tenantId ?? null,
			organizationId: envelope.organizationId ?? null,
			userId: envelope.actor?.userId ?? envelope.userId ?? envelope.principal?.id ?? null
		}

		await this.runWithJobContext(envelope, async () => {
			this.logger.debug(
				`Processing managed queue job ${managedJob.id} ${envelope.pluginName}/${envelope.queueName}/${envelope.jobName}`
			)
			if (envelope.control) {
				await runControlledJob(this.controls, this.controlRunner, job, executionPool, (control) =>
					Promise.resolve(handler(managedJob, { ...jobContext, control }))
				)
			} else await handler(managedJob, jobContext)
		})
	}

	private async runWithJobContext<T>(envelope: ManagedQueueEnvelope, task: () => Promise<T>): Promise<T> {
		const tenantId = envelope.tenantId ?? undefined
		const organizationId = envelope.organizationId ?? undefined
		const user = await this.resolveJobUser(envelope, tenantId, organizationId)
		const headers: Record<string, string> = {
			...(tenantId ? { ['tenant-id']: tenantId } : {}),
			...(organizationId ? { ['organization-id']: organizationId } : {}),
			['x-scope-level']: organizationId ? 'organization' : 'tenant'
		}
		const request: Partial<IncomingMessage> & { user?: IUser } = { user, headers }
		const response: Partial<ServerResponse> = {}

		return new Promise<T>((resolve, reject) => {
			runWithRequestContext(request, response, () => {
				runWithLegacyRequestContext(request, () => {
					const grant = envelope.delegation?.executionGrant
					const authorized = grant ? this.identities.assertExecutionGrant() : Promise.resolve()
					authorized.then(task).then(resolve, reject)
				})
			})
		})
	}

	private async resolveJobUser(
		envelope: ManagedQueueEnvelope,
		tenantId: string | undefined,
		organizationId: string | undefined
	): Promise<IUser | undefined> {
		if (envelope.delegation?.executionGrant && envelope.actor?.type !== 'delegated_user')
			throw new Error('Managed queue execution grant requires a delegated actor')
		if (envelope.actor) {
			const actor = await this.restoreActor(envelope.actor, tenantId, organizationId)
			return envelope.delegation
				? this.attachDelegation(actor, envelope.delegation, tenantId, organizationId)
				: actor
		}

		// Compatibility for jobs created before actor and delegation were split.
		if (envelope.principal) {
			const actor =
				envelope.principal.id && tenantId
					? await this.loadActor(envelope.principal.id, tenantId, organizationId)
					: undefined
			return this.restorePrincipal(envelope.principal, actor, tenantId, organizationId)
		}
		if (tenantId && envelope.userId) {
			return this.loadActor(envelope.userId, tenantId, organizationId)
		}
		return undefined
	}

	private async restoreActor(
		snapshot: ManagedQueueActorSnapshot,
		tenantId: string | undefined,
		organizationId: string | undefined
	): Promise<IUser> {
		if (!tenantId || snapshot.tenantId !== tenantId) {
			throw new Error('Managed queue actor tenant does not match the job envelope')
		}
		if ((snapshot.organizationId ?? null) !== (organizationId ?? null)) {
			throw new Error('Managed queue actor organization does not match the job envelope')
		}
		return this.loadActor(snapshot.userId, tenantId, organizationId)
	}

	private loadActor(userId: string, tenantId: string, organizationId?: string): Promise<IUser> {
		return this.identities.resolve(userId, tenantId, organizationId)
	}

	private attachDelegation(
		actor: IUser,
		snapshot: ManagedQueueDelegationSnapshot,
		tenantId: string | undefined,
		organizationId: string | undefined
	): IApiPrincipal {
		const source = snapshot.executionGrant && clientSecretGrantSourceSchema.parse(snapshot.executionGrant)
		const delegatedTenantId = this.validateDelegation(snapshot, tenantId, organizationId, !!source)
		const principal = this.buildDelegatedActor(actor, snapshot, delegatedTenantId)
		if (source) principal.grantSource = source
		return principal
	}

	private restorePrincipal(
		snapshot: ManagedQueuePrincipalSnapshot,
		actor: IUser | undefined,
		tenantId: string | undefined,
		organizationId: string | undefined
	): IApiPrincipal {
		const delegatedTenantId = this.validateDelegation(snapshot, tenantId, organizationId)
		const legacyActor: IUser = actor ?? {
			...(snapshot.id ? { id: snapshot.id } : {}),
			tenantId: delegatedTenantId
		}
		return this.buildDelegatedActor(legacyActor, snapshot, delegatedTenantId)
	}

	private validateDelegation(
		snapshot: ManagedQueueDelegationSnapshot,
		tenantId: string | undefined,
		organizationId: string | undefined,
		revalidateGrant = false
	): string {
		if (!tenantId || snapshot.tenantId !== tenantId) {
			throw new Error('Managed queue delegation tenant does not match the job envelope')
		}
		if ((snapshot.organizationId ?? null) !== (organizationId ?? null)) {
			throw new Error('Managed queue delegation organization does not match the job envelope')
		}
		if (
			snapshot.clientSecretExpiresAt &&
			(!Number.isFinite(Date.parse(snapshot.clientSecretExpiresAt)) ||
				(!revalidateGrant && Date.parse(snapshot.clientSecretExpiresAt) <= Date.now()))
		) {
			throw new Error('Managed queue delegation expired')
		}
		return tenantId
	}

	private buildDelegatedActor(
		actor: IUser,
		snapshot: ManagedQueueDelegationSnapshot,
		tenantId: string
	): IApiPrincipal {
		const apiKey: IApiKey | undefined = snapshot.apiKey
			? {
					token: MANAGED_QUEUE_DELEGATED_API_KEY_TOKEN,
					tenantId: snapshot.apiKey.tenantId,
					...(snapshot.apiKey.type ? { type: snapshot.apiKey.type } : {}),
					...(snapshot.apiKey.entityId ? { entityId: snapshot.apiKey.entityId } : {}),
					...(snapshot.apiKey.organizationId ? { organizationId: snapshot.apiKey.organizationId } : {}),
					...(snapshot.apiKey.userId ? { userId: snapshot.apiKey.userId } : {})
				}
			: undefined

		return {
			...actor,
			tenantId,
			principalType: snapshot.principalType,
			apiKey,
			// @deprecated Old persisted jobs may have only an API key binding.
			// Normalize here once; consumers never fall back to that representation.
			resourceScope: snapshot.resourceScope ?? (apiKey ? resourceScopeFromApiKey(apiKey) : undefined),
			clientSecretExpiresAt: snapshot.clientSecretExpiresAt
				? new Date(snapshot.clientSecretExpiresAt)
				: undefined,
			ownerUserId: snapshot.ownerUserId ?? null,
			apiKeyUserId: snapshot.apiKeyUserId ?? null,
			requestedUserId: snapshot.requestedUserId ?? null,
			requestedOrganizationId: snapshot.requestedOrganizationId ?? null,
			clientSecretBindingType: snapshot.clientSecretBindingType ?? null,
			clientSecretId: snapshot.clientSecretId ?? null,
			enterpriseH5Scope: snapshot.enterpriseH5Scope ?? null
		}
	}
}

export const SANDBOX_BROWSER_EXECUTOR_CONCURRENCY = getConfig().managedQueueOptions?.sandboxBrowserConcurrency ?? 1

/** Browser-heavy API-local consumer, isolated in its own pool with a conservative default concurrency. */
@Injectable()
@Processor(MANAGED_QUEUE_SANDBOX_BROWSER_QUEUE_NAME, {
	concurrency: SANDBOX_BROWSER_EXECUTOR_CONCURRENCY,
	autorun: managedQueuePoolAutorun('sandbox-browser')
})
export class SandboxBrowserManagedQueueProcessor extends ManagedQueueProcessor {
	constructor(
		registry: ManagedQueueHandlerRegistryService,
		identities: ManagedQueueIdentityAdapter,
		controls: TaskControlStore,
		runner: TaskControlRunner
	) {
		super(registry, identities, controls, runner)
	}

	async process(job: Job<ManagedQueueEnvelope>): Promise<void> {
		return this.processForPool(job, 'sandbox-browser')
	}
}

/** Process roles are read through server-config before Nest constructs consumers. */
export function managedQueuePoolAutorun(
	_pool: ManagedQueueExecutionPool,
	options = getConfig().managedQueueOptions
): boolean {
	return options?.autorun ?? true
}

@Injectable()
@Processor(MANAGED_QUEUE_CONTROLLED_NAME, {
	concurrency: MANAGED_QUEUE_WORKER_CONCURRENCY,
	autorun: managedQueuePoolAutorun('default')
})
export class ControlledManagedQueueProcessor extends ManagedQueueProcessor {
	constructor(
		registry: ManagedQueueHandlerRegistryService,
		identities: ManagedQueueIdentityAdapter,
		controls: TaskControlStore,
		runner: TaskControlRunner
	) {
		super(registry, identities, controls, runner)
	}
	async process(job: Job<ManagedQueueEnvelope>) {
		job.data = parseControlledEnvelope(job.data)
		if (job.data.controlProtocol) throw controlAdmissionUnavailable('protocol')
		return super.process(job)
	}
}

@Injectable()
@Processor(MANAGED_QUEUE_CONTROLLED_BROWSER_NAME, {
	concurrency: SANDBOX_BROWSER_EXECUTOR_CONCURRENCY,
	autorun: managedQueuePoolAutorun('sandbox-browser')
})
export class ControlledBrowserManagedQueueProcessor extends SandboxBrowserManagedQueueProcessor {
	constructor(
		registry: ManagedQueueHandlerRegistryService,
		identities: ManagedQueueIdentityAdapter,
		controls: TaskControlStore,
		runner: TaskControlRunner
	) {
		super(registry, identities, controls, runner)
	}
	async process(job: Job<ManagedQueueEnvelope>) {
		job.data = parseControlledEnvelope(job.data)
		if (job.data.controlProtocol) throw controlAdmissionUnavailable('protocol')
		return super.process(job)
	}
}

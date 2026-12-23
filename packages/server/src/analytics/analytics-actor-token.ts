// The API is passed explicitly. The invocation ID prevents a nested callback,
// including one with the same actor, from borrowing a retained parent API.
import { ForbiddenException } from '@nestjs/common'
import type { QueryBus } from '@nestjs/cqrs'
import {
	RequestContext,
	ResolveConnectorIntegrationQuery,
	SYSTEM_GLOBAL_SCOPE,
	type ActorTokenApi,
	type AnalyticsProviderContext,
	type AnalyticsProviderRegistry,
	type AnalyticsQueryProvider
} from '@xpert-ai/plugin-sdk'
import { AsyncLocalStorage } from 'node:async_hooks'
import { z } from 'zod/v3'
import type { ActorTokenRuntimeService } from '../actor-token/actor-token-runtime.service'
import { pluginCallers, requirePluginCallers } from '../plugin/plugin-caller'
import { providerOrigin } from '../plugin/provider-origin'
import { isPublicVisitorSession } from '../shared/guards/credential-access.policy'
import { authorizeAnalyticsActor } from './analytics-errors'

const invocations = new AsyncLocalStorage<symbol | undefined>()
const connection = z.object({
	baseUrl: z.string().url(),
	audience: z
		.string()
		.min(1)
		.max(512)
		.refine((value) => value === value.trim() && !value.includes(','))
})

type ConnectionAccess =
	| { readConnectionOptions(): Promise<unknown> }
	| { integrationId: unknown; queries: QueryBus; executionId?: string; revalidate(): Promise<void> }

export async function withAnalyticsActorToken<T>(
	providers: AnalyticsProviderRegistry,
	tokens: ActorTokenRuntimeService,
	provider: AnalyticsQueryProvider,
	context: Pick<AnalyticsProviderContext, 'actor' | 'signal' | 'deadlineAt'>,
	access: ConnectionAccess | undefined,
	run: (api?: ActorTokenApi) => Promise<T>
): Promise<T> {
	if (!access || provider.descriptor.id !== 'data-xpert.ontology') return invocations.run(undefined, run)
	const chain = pluginCallers().length ? requirePluginCallers() : undefined
	const source = providers.getSource(provider)
	const { signal, deadlineAt } = context
	const { tenantId, organizationId, userId } = context.actor
	const actor = { tenantId, organizationId, userId }
	if (
		source.kind !== 'plugin' ||
		source.scopeKey !== SYSTEM_GLOBAL_SCOPE ||
		source.pluginName !== '@xpert-ai/plugin-analytics-data-xpert' ||
		chain?.some(
			(caller) =>
				caller.tenantId !== tenantId || caller.organizationId !== organizationId || caller.userId !== userId
		)
	)
		throw new ForbiddenException()

	const validate = providerOrigin(provider, source)
	const invocation = Symbol()
	let active = true
	function check() {
		if (
			!active ||
			signal.aborted ||
			Date.now() >= deadlineAt ||
			invocations.getStore() !== invocation ||
			(chain ? requirePluginCallers(chain) !== chain : pluginCallers().length > 0) ||
			!validate ||
			!providers.list(organizationId).includes(provider) ||
			isPublicVisitorSession(RequestContext.currentApiPrincipal())
		)
			throw new ForbiddenException()
		validate()
		authorizeAnalyticsActor(actor)
	}

	// Setup already owns a configuration-grant and connection-fingerprint check.
	// Queries and authoring resolve only the selected integration, never plugin options.
	const readConnection = async () => {
		check()
		let options: unknown
		if ('readConnectionOptions' in access) {
			options = await access.readConnectionOptions()
		} else {
			const { integrationId } = access
			if (typeof integrationId !== 'string' || !integrationId) throw new ForbiddenException()
			await access.revalidate()
			check()
			const integration = await access.queries.execute(
				new ResolveConnectorIntegrationQuery(integrationId, 'analytics-data-xpert', {
					tenantId,
					organizationId
				})
			)
			options = integration?.options
		}
		check()
		const parsed = connection.safeParse(options)
		if (!parsed.success) throw new ForbiddenException()
		return parsed.data
	}

	return invocations.run(invocation, async () => {
		try {
			const initial = await readConnection()
			check()
			const issuer = tokens.createScopedApi(
				'executionId' in access ? { ...actor, executionId: access.executionId } : actor
			)
			const assertCurrent = async () => {
				const current = await readConnection()
				if (initial.audience !== current.audience || initial.baseUrl !== current.baseUrl)
					throw new ForbiddenException()
				check()
			}
			const api: ActorTokenApi = {
				async getToken(input) {
					check()
					if (
						input?.audience !== initial.audience ||
						input.act !== undefined ||
						input.ttlSeconds !== undefined
					)
						throw new ForbiddenException()
					await assertCurrent()
					check()
					const token = await issuer.getToken({ audience: initial.audience })
					await assertCurrent()
					check()
					if (token.audience !== initial.audience) throw new ForbiddenException()
					return { ...token }
				}
			}
			return await run(Object.freeze(api))
		} finally {
			active = false
		}
	})
}

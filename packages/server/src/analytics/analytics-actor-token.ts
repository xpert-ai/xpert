// Only an authorized provider invocation may borrow its viewer's identity.
// A retained callback, nested provider or another View must not inherit it.
import { ForbiddenException } from '@nestjs/common'
import type { QueryBus } from '@nestjs/cqrs'
import {
	ActorTokenRuntimeFactoryCapability,
	RequestContext,
	ResolveConnectorIntegrationQuery,
	SYSTEM_GLOBAL_SCOPE,
	type ActorTokenApi,
	type ActorTokenRequest,
	type AnalyticsProviderContext,
	type AnalyticsProviderRegistry,
	type AnalyticsQueryProvider,
	type RuntimeCapabilityReader
} from '@xpert-ai/plugin-sdk'
import { AsyncLocalStorage } from 'node:async_hooks'
import { z } from 'zod/v3'
import { pluginCallers, requirePluginCallers } from '../plugin/plugin-caller'
import { providerOrigin } from '../plugin/provider-origin'
import { isPublicVisitorSession } from '../shared/guards/credential-access.policy'
import { authorizeAnalyticsActor } from './analytics-errors'

const invocations = new AsyncLocalStorage<((root: RuntimeCapabilityReader) => ActorTokenApi) | undefined>()
const connection = z.object({
	audience: z
		.string()
		.trim()
		.min(1)
		.max(512)
		.refine((value) => !value.includes(','))
})

/** Host binding for the existing operation capability. The factory never crosses the View boundary. */
export function currentAnalyticsActorToken(root: RuntimeCapabilityReader) {
	return invocations.getStore()?.(root)
}

export async function withAnalyticsActorToken<T>(
	providers: AnalyticsProviderRegistry,
	queries: QueryBus,
	provider: AnalyticsQueryProvider,
	context: AnalyticsProviderContext,
	run: () => Promise<T>
): Promise<T> {
	// No ambient grant for other providers, even when invoked from a privileged query.
	if (
		!pluginCallers().length ||
		context.source.kind !== 'definition' ||
		provider.descriptor.id !== 'data-xpert.ontology'
	)
		return invocations.run(undefined, run)

	const chain = requirePluginCallers()
	const source = providers.getSource(provider)
	const { integrationId } = context.options
	const { signal, deadlineAt, executionId } = context
	const { tenantId, organizationId, userId } = context.actor
	const actor = { tenantId, organizationId, userId }
	if (
		source.kind !== 'plugin' ||
		source.scopeKey !== SYSTEM_GLOBAL_SCOPE ||
		source.pluginName !== '@xpert-ai/plugin-analytics-data-xpert' ||
		typeof integrationId !== 'string' ||
		!integrationId ||
		chain.some(
			(caller) =>
				caller.tenantId !== tenantId || caller.organizationId !== organizationId || caller.userId !== userId
		)
	)
		throw new ForbiddenException()
	const validate = providerOrigin(provider, source)
	let active = true
	function check() {
		if (
			!active ||
			signal.aborted ||
			Date.now() >= deadlineAt ||
			invocations.getStore() !== bind ||
			requirePluginCallers(chain) !== chain ||
			!validate ||
			!providers.list(organizationId).includes(provider) ||
			isPublicVisitorSession(RequestContext.currentApiPrincipal())
		)
			throw new ForbiddenException()
		validate()
		authorizeAnalyticsActor(actor)
	}

	const bind = (root: RuntimeCapabilityReader): ActorTokenApi => {
		check()
		const issuer = root.require(ActorTokenRuntimeFactoryCapability).createScopedApi({ ...actor, executionId })
		return Object.freeze({
			async getToken(input?: ActorTokenRequest) {
				check()
				const audience = input?.audience
				if (typeof audience !== 'string' || input?.act !== undefined || input?.ttlSeconds !== undefined)
					throw new ForbiddenException()
				const integration = await queries.execute(
					new ResolveConnectorIntegrationQuery(integrationId, 'analytics-data-xpert', {
						tenantId,
						organizationId
					})
				)
				check()
				const options = connection.safeParse(integration?.options)
				if (!options.success || audience !== options.data.audience) throw new ForbiddenException()
				const result = await issuer.getToken({ audience })
				check()
				return result
			}
		})
	}

	try {
		return await invocations.run(bind, run)
	} finally {
		active = false
	}
}

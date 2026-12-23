// DB Studio's adapter may outlive a callback only for an explicit transaction.
// Each subsequent use requires a fresh host-authorized operation. Cleanup is always safe.
import { ForbiddenException } from '@nestjs/common'
import { ViewOperations } from '../view-extension/view-operations'
import { requirePluginCallers, viewSessionCaller, type PluginCallerChain } from '../plugin/plugin-caller'
import {
	DataSourceRuntimeCapability,
	type RuntimeCapabilityReader,
	type RuntimePermission,
	type DatabaseWorkbenchAdapter,
	type DataSourceRuntimeApi
} from '@xpert-ai/plugin-sdk'

interface DatabaseViewScope {
	chain: PluginCallerChain
	check: () => void
	parent: RuntimeCapabilityReader
	permission?: RuntimePermission
}
export const dataSourceView = {
	adapt(scope: DatabaseViewScope) {
		const source = scope.parent.get(DataSourceRuntimeCapability)
		if (!source) return
		const db = (!scope.permission || scope.permission.operations.includes('open')) && viewDatabase(scope, source)
		if (db) return { guarded: db }
		// Ordinary Views only get safe summaries. Never forward the unbound open method.
		return { source: { list: source.list?.bind(source) } }
	}
}

function viewDatabase(scope: DatabaseViewScope, source: DataSourceRuntimeApi) {
	const view = scope.chain[0].view
	if (
		(view?.operation !== ViewOperations.ReadData && view?.operation !== ViewOperations.ExecuteAction) ||
		view.key !== 'db_studio_workbench' ||
		!view.context.capabilities?.features?.includes('db-studio-explore')
	)
		return undefined
	const current = viewSessionCaller(scope.chain)
	const { userId, tenantId, organizationId } = scope.chain[0]
	function identity(actor: Parameters<DataSourceRuntimeApi['list']>[0]) {
		scope.check()
		if (
			!actor ||
			!userId ||
			!tenantId ||
			!organizationId ||
			actor.userId !== userId ||
			actor.tenantId !== tenantId ||
			actor.organizationId !== organizationId
		)
			throw new ForbiddenException()
		return { userId, tenantId, organizationId }
	}
	return {
		async list(actor) {
			const result = await source.list(identity(actor))
			scope.check()
			return result
		},
		async open(input) {
			const adapter = await source.open({
				actor: identity(input.actor),
				dataSourceId: input.dataSourceId,
				location: input.location
			})
			try {
				scope.check()
			} catch (error) {
				await adapter.close()
				throw error
			}
			let active = false
			let closed = false
			async function run<T>(work: () => Promise<T>, ...allowed: string[]) {
				const chain = current()
				const callback = chain[0].view
				const { runtimePermissions } = chain[0]
				if (
					closed ||
					!callback?.context.capabilities?.features?.includes('db-studio-explore') ||
					(runtimePermissions &&
						!runtimePermissions.some(
							(p) => p.capability === DataSourceRuntimeCapability.id && p.operations.includes('open')
						))
				)
					throw new ForbiddenException()
				const action = callback.operation === ViewOperations.ExecuteAction ? callback.actionKey : undefined
				if (
					(!active && action !== 'cancel' && chain !== scope.chain) ||
					((active || action === 'transaction') &&
						!callback.context.capabilities.features.includes('db-studio-changes')) ||
					(allowed.length
						? !action || !allowed.includes(action)
						: !action && callback.operation !== ViewOperations.ReadData)
				)
					throw new ForbiddenException()
				const result = await work()
				if (requirePluginCallers(chain) !== chain) throw new ForbiddenException()
				return result
			}
			return Object.freeze({
				engine: adapter.engine,
				capabilities: () => run(() => adapter.capabilities()),
				locations: () => run(() => adapter.locations()),
				objects: (value) => run(() => adapter.objects(value)),
				describe: (value) => run(() => adapter.describe(value)),
				// Plan approval and writes are chat-only. Snapshot the mode before the asynchronous permission check.
				query: async (value, signal) => {
					if (value.mode !== 'read') throw new ForbiddenException()
					return run(() => adapter.query({ ...value, mode: 'read' }, signal), 'run_query')
				},
				explain: (value, signal) =>
					run(() => adapter.explain(value, signal), 'explain', 'propose_change', 'row_update'),
				transaction: async (action) => {
					if (action !== 'begin' && action !== 'commit' && action !== 'rollback')
						throw new ForbiddenException()
					await run(async () => {
						if ((action === 'begin') === active) throw new ForbiddenException()
						active = false
						await adapter.transaction(action)
					}, 'transaction')
					active = action === 'begin'
				},
				importRows: async () => {
					throw new ForbiddenException()
				},
				cancel: () => run(() => adapter.cancel(), 'cancel'),
				close: () => {
					closed = true
					return adapter.close()
				}
			} satisfies DatabaseWorkbenchAdapter)
		}
	} satisfies Pick<DataSourceRuntimeApi, 'open' | 'list'>
}

import type { RuntimeCapabilityRegistry } from '../../core/runtime-capability'
import { DataSourceRuntimeCapability } from '../datasource/workbench'
import type { AnalyticsProviderContext } from './analytics-provider'

/**
 * Shared authorization for providers explicitly opting into database Token sharing.
 * Call after provider-specific payload validation. The host owns management policy;
 * only its trusted actor/source and configuration revision cross this boundary.
 * This does not open a connection or execute the query.
 */
export async function authorizeDataSourceTokenSharing(
  runtime: Pick<RuntimeCapabilityRegistry, 'require'>,
  context: Pick<AnalyticsProviderContext, 'actor' | 'source'>
): Promise<{ sourceVersion: string }> {
  if (context.source.kind !== 'data-source') throw new Error('ANALYTICS_SOURCE_UNAVAILABLE')
  const source = runtime.require(DataSourceRuntimeCapability)
  if (typeof source.assertManage !== 'function') throw new Error('ANALYTICS_TOKEN_SHARING_UNAVAILABLE')
  const { revision } = await source.assertManage({ actor: context.actor, dataSourceId: context.source.dataSourceId })
  return { sourceVersion: revision }
}

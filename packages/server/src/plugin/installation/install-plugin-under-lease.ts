// Recheck persisted installations under the same store lease as installation.
// A resumed setup may observe staging or a lost response; it must not replace an existing plugin.
import { BadRequestException } from '@nestjs/common'
import { RequestContext, SYSTEM_GLOBAL_SCOPE, resolveTenantGlobalScopeKey } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import type { RuntimeControlService } from '../../runtime-control/runtime-control.service'
import type { PluginInstanceService } from '../plugin-instance.service'
import type { PluginInstallInput, PluginInstallResult, LoadedPluginRecord } from '../types'
import { normalizePluginName } from '../types'
import { resolvePluginRuntimeRevision } from '../plugin-runtime-revision'
import type { PluginInstallOptions } from './plugin-archive-installation'
import { replayPluginPublications } from './plugin-publication'
import type { PluginStoreLease } from './plugin-store-lock'
import { withOrganizationPluginStoreLock } from '../organization-plugin.store'

export function installPluginUnderLease(
	body: PluginInstallInput,
	options: PluginInstallOptions,
	instances: PluginInstanceService,
	runtime: RuntimeControlService,
	findLoaded: (name: string, organizationId: string) => LoadedPluginRecord | undefined,
	install: (lease: PluginStoreLease) => Promise<PluginInstallResult>
): Promise<PluginInstallResult> {
	return withOrganizationPluginStoreLock({}, async (lease) => {
		if (!(await replayPluginPublications(instances, runtime, lease))) {
			throw new BadRequestException(t('server:Error.PluginPublicationPending'))
		}
		if (options.reuseVisibleInstallation) {
			const organizationId = RequestContext.getOrganizationId()
			const name = normalizePluginName(body.pluginName)
			const visible = await instances.findVisibleInOrganization(organizationId)
			const installed = visible
				.filter((item) => normalizePluginName(item.packageName ?? item.pluginName) === name)
				.sort(
					(a, b) => Number(b.organizationId === organizationId) - Number(a.organizationId === organizationId)
				)[0]
			const loaded = findLoaded(name, organizationId)
			if (installed || loaded) {
				await lease.assertOwned()
				return {
					success: true,
					name,
					packageName: name,
					organizationId: installed?.organizationId ?? loaded?.organizationId,
					currentVersion: installed?.version ?? loaded?.instance.meta.version,
					restartRequired: installed?.pendingRestart === true,
					runtimeRequirements: installed
						? [
								{
									pluginName: name,
									scopeKey:
										installed.scopeKey ??
										(installed.level === 'system'
											? SYSTEM_GLOBAL_SCOPE
											: installed.level === 'tenant'
												? resolveTenantGlobalScopeKey(installed.tenantId)
												: installed.organizationId),
									version: installed.version,
									runtimeRevision: resolvePluginRuntimeRevision(installed),
									state: 'loaded'
								}
							]
						: undefined
				}
			}
		}
		return install(lease)
	})
}

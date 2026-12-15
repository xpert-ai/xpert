import { dependencyMessage } from './dependency-errors'
// One store lease covers planning, staging and publication. No plugin activates until the closure is complete.
import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common'
import type {
	IPluginInstallResult,
	IRuntimePluginRequirement,
	PluginDependency,
	PluginMarketplaceAppConfig
} from '@xpert-ai/contracts'
import {
	GLOBAL_ORGANIZATION_SCOPE,
	RequestContext,
	SYSTEM_GLOBAL_SCOPE,
	resolveTenantGlobalScopeKey
} from '@xpert-ai/plugin-sdk'
import { randomUUID } from 'node:crypto'
import { PluginManagementService } from '../plugin-management.service'
import { PluginInstanceService } from '../plugin-instance.service'
import { RuntimeControlService } from '../../runtime-control/runtime-control.service'
import { withOrganizationPluginStoreLock } from '../organization-plugin.store'
import { publishCommittedPlugin, replayPluginPublications } from '../installation/plugin-publication'
import { canManageSystemPlugins, canManageTenantPlugins } from '../plugin-update.utils'
import { resolvePluginRuntimeRevision } from '../plugin-runtime-revision'
import { normalizePluginName } from '../types'
import { ApplicationPluginSource } from './application-plugin-source.service'
import { resolvePluginDependencyPlan, type DependencyCandidate } from './plugin-dependency-plan'

@Injectable()
export class ApplicationPluginInstaller {
	constructor(
		private readonly source: ApplicationPluginSource,
		private readonly management: PluginManagementService,
		private readonly instances: PluginInstanceService,
		private readonly runtime: RuntimeControlService
	) {}

	async install(
		pluginName: string,
		appName: string,
		fallback?: PluginMarketplaceAppConfig,
		additional: PluginDependency[] = [],
		installVersion?: string
	): Promise<IPluginInstallResult> {
		return withOrganizationPluginStoreLock({}, async (lease) => {
			// Loading a staged legacy plugin can reveal template dependencies absent from its package manifest.
			// Replan after each stage, retaining all installed artifacts, and publish only the final closure.
			for (let pass = 0; pass < 65; pass++) {
				const plan = await resolvePluginDependencyPlan(pluginName, async (name, range) => {
					const candidate = await this.source.read(
						name,
						range,
						name === pluginName ? appName : undefined,
						name === pluginName ? fallback : undefined,
						false,
						name === pluginName ? installVersion : undefined
					)
					return name === pluginName
						? { ...candidate, dependencies: [...candidate.dependencies, ...additional] }
						: candidate
				})
				await this.assertInstallable(plan)
				const missing = plan.find((item) => !item.installed)
				if (missing) {
					const result = await this.management.installPlugin(
						{ pluginName: missing.pluginName, version: missing.version, source: 'marketplace' },
						{
							reuseVisibleInstallation: true,
							deferActivation: true,
							requiredLevel: missing.level
						}
					)
					if (!result.success)
						throw new BadRequestException(dependencyMessage('Install', { pluginName: missing.pluginName }))
					continue
				}
				const rows = await this.instances.findVisibleInOrganization(RequestContext.getOrganizationId())
				const requirements: IRuntimePluginRequirement[] = plan.map((item) => {
					const row = rows
						.filter((row) => normalizePluginName(row.packageName ?? row.pluginName) === item.pluginName)
						.sort(
							(a, b) =>
								Number(b.organizationId === RequestContext.getOrganizationId()) -
								Number(a.organizationId === RequestContext.getOrganizationId())
						)[0]
					const loaded = this.management.findLoadedPlugin(
						item.pluginName,
						RequestContext.getOrganizationId(),
						true
					)
					return {
						pluginName: item.pluginName,
						version: item.version,
						state: 'loaded',
						scopeKey:
							row?.scopeKey ??
							loaded?.scopeKey ??
							(item.level === 'system'
								? SYSTEM_GLOBAL_SCOPE
								: item.level === 'tenant'
									? resolveTenantGlobalScopeKey(row?.tenantId)
									: RequestContext.getOrganizationId()),
						...(row ? { runtimeRevision: resolvePluginRuntimeRevision(row) } : {})
					}
				})
				const result: IPluginInstallResult = {
					success: true,
					name: pluginName,
					packageName: pluginName,
					organizationId: RequestContext.getOrganizationId(),
					runtimeRequirements: requirements
				}
				if (plan.every((item) => item.ready)) return result
				const sameRequirement = (left: IRuntimePluginRequirement, right: IRuntimePluginRequirement) =>
					left.pluginName === right.pluginName &&
					left.scopeKey === right.scopeKey &&
					left.version === right.version &&
					left.runtimeRevision === right.runtimeRevision &&
					left.state === right.state
				const previous = rows.find(
					(row) =>
						row.runtimePublication?.requirements?.length === requirements.length &&
						row.runtimePublication.requirements.every((item) =>
							requirements.some((target) => sameRequirement(item, target))
						)
				)?.runtimePublication
				const anchor = requirements.find((item) =>
					rows.some((row) => row.scopeKey === item.scopeKey && row.pluginName === item.pluginName)
				)
				if (!anchor) throw new BadRequestException('No persisted plugin is available for activation')
				const publication = previous ?? {
					publicationId: randomUUID(),
					pluginName: anchor.pluginName,
					scopeKey: anchor.scopeKey,
					requirements
				}
				if (!previous) {
					// Never overwrite an unrelated unacknowledged intent on the anchor row.
					if (
						rows.some(
							(row) =>
								row.scopeKey === anchor.scopeKey &&
								row.pluginName === anchor.pluginName &&
								row.runtimePublication
						) &&
						!(await replayPluginPublications(this.instances, this.runtime, lease))
					) {
						throw new BadRequestException(dependencyMessage('Pending'))
					}
					await this.instances.saveRuntimePublication(publication, lease)
				}
				const convergence = await publishCommittedPlugin(this.instances, this.runtime, publication, lease)
				return {
					...result,
					...(convergence.scheduled
						? { runtimeConvergence: { generation: convergence.generation } }
						: { restartRequired: true })
				}
			}
			throw new BadRequestException(dependencyMessage('Limit'))
		})
	}

	private async assertInstallable(plan: DependencyCandidate[]) {
		const tenantId = RequestContext.currentTenantId()
		const defaultTenantId = await this.instances.getDefaultTenantId()
		for (const item of plan.filter((item) => !item.installed)) {
			if (
				item.level === 'system' &&
				(tenantId !== defaultTenantId || !canManageSystemPlugins(GLOBAL_ORGANIZATION_SCOPE, defaultTenantId))
			) {
				throw new ForbiddenException(dependencyMessage('Forbidden', { pluginName: item.pluginName }))
			}
			if (item.level === 'tenant' && !canManageTenantPlugins(tenantId))
				throw new ForbiddenException(dependencyMessage('Forbidden', { pluginName: item.pluginName }))
		}
	}
}

import { IQueryHandler, QueryHandler } from '@nestjs/cqrs'
import { NotFoundException } from '@nestjs/common'
import type { SetupApplicationPluginReadiness } from '@xpert-ai/contracts'
import { GetApplicationPluginReadinessQuery } from '../get-application-plugin-readiness.query'
import { ApplicationPluginSource } from '../../application-dependencies/application-plugin-source.service'
import { resolvePluginDependencyPlan } from '../../application-dependencies/plugin-dependency-plan'
import { assertSetupApplicationAccess } from '../../setup-applications/setup-application-access'
import { SetupApplicationCatalog } from '../../setup-applications/setup-application-catalog'

@QueryHandler(GetApplicationPluginReadinessQuery)
export class GetApplicationPluginReadinessHandler implements IQueryHandler<GetApplicationPluginReadinessQuery> {
	constructor(
		private readonly catalog: SetupApplicationCatalog,
		private readonly source: ApplicationPluginSource
	) {}

	async execute({
		pluginName,
		appName
	}: GetApplicationPluginReadinessQuery): Promise<SetupApplicationPluginReadiness> {
		assertSetupApplicationAccess()
		const additional = this.catalog.find(pluginName, appName)?.pluginDependencies ?? []
		try {
			const plan = await resolvePluginDependencyPlan(pluginName, async (name, range) => {
				const candidate = await this.source.read(
					name,
					range,
					name === pluginName ? appName : undefined,
					undefined,
					true
				)
				return name === pluginName
					? { ...candidate, dependencies: [...candidate.dependencies, ...additional] }
					: candidate
			})
			return {
				ready: plan.every((item) => item.ready),
				plugins: plan.map(({ pluginName, version, installed, ready }) => ({
					pluginName,
					version,
					installed,
					ready
				}))
			}
		} catch (error) {
			if (error instanceof NotFoundException) return { ready: false, plugins: [] }
			throw error
		}
	}
}

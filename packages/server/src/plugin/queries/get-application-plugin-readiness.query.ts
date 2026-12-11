import { Query } from '@nestjs/cqrs'
import type { SetupApplicationPluginReadiness } from '@xpert-ai/contracts'

export class GetApplicationPluginReadinessQuery extends Query<SetupApplicationPluginReadiness> {
	constructor(
		public readonly pluginName: string,
		public readonly appName: string
	) {
		super()
	}
}

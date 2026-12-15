import { Command } from '@nestjs/cqrs'
import type { IPluginInstallResult } from '@xpert-ai/contracts'

/** Ensure a curated application's plugin is installed; requires authenticated organization plugin-management rights. */
export class EnsureSetupApplicationPluginCommand extends Command<IPluginInstallResult> {
	constructor(
		readonly pluginName: string,
		readonly appName: string
	) {
		super()
	}
}

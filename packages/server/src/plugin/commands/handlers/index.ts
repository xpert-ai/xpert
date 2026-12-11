import { UpdatePluginHandler } from './update-plugin.handler'
import { DeployPluginArchiveHandler } from './deploy-plugin-archive.handler'
import { EnsureSetupApplicationPluginHandler } from './ensure-setup-application-plugin.handler'

export const CommandHandlers = [UpdatePluginHandler, DeployPluginArchiveHandler, EnsureSetupApplicationPluginHandler]

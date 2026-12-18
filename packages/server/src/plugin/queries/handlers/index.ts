import { GetApplicationPluginReadinessHandler } from './get-application-plugin-readiness.handler'
import { ResolvePluginArtifactNamespaceHandler } from './resolve-plugin-artifact-namespace.handler'
import { GetPluginSkillDocumentHandler } from './get-plugin-skill-document.handler'
import { ResolveLatestPluginVersionHandler } from './resolve-latest-plugin-version.handler'
import { ListSetupApplicationIdentitiesHandler, ListSetupApplicationsHandler } from './list-setup-applications.handler'

export const QueryHandlers = [
	GetApplicationPluginReadinessHandler,
	ListSetupApplicationIdentitiesHandler,
	ListSetupApplicationsHandler,
	ResolvePluginArtifactNamespaceHandler,
	GetPluginSkillDocumentHandler,
	ResolveLatestPluginVersionHandler
]

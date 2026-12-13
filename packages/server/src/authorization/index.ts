export {
	RESOURCE_ACTION_METADATA,
	ResourceAction,
	ResourcePolicy,
	type ActionKey,
	type AuthorizationInput,
	type AuthorizationDecision,
	type ResourceAccessPolicy,
	type ResourceGrant
} from './model'
export { AuthorizationService } from './authorization.service'
export { AuthorizationModule } from './authorization.module'
export { PolicySource, type PolicyScope, type PolicySet } from './policy-source'

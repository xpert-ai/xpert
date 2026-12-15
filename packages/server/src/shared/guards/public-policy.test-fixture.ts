import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { type AuthorizationInput, type ResourceAccessPolicy, ResourcePolicy } from '../../authorization/model'

@ResourcePolicy('assistant')
export class FixturePublicPolicy implements ResourceAccessPolicy {
	async resolve({ resource, context, action }: AuthorizationInput) {
		if (
			action !== 'fixture.read' ||
			resource.kind !== 'assistant' ||
			!('xpertId' in resource) ||
			!resource.xpertId?.trim() ||
			context.http?.method !== 'GET'
		)
			return undefined
		return { resourceId: resource.xpertId, role: 'visitor', permission: AIPermissionsEnum.CHAT_VIEW }
	}
}

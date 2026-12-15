import { IncomingMessage } from 'node:http'
import { Socket } from 'node:net'
import { Reflector } from '@nestjs/core'
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host'
import { AGENT_WORKBENCH_SLOT, AIPermissionsEnum, type IApiPrincipal } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ResourcePolicy } from '../authorization/model'
import { AuthorizationService, ResourcePolicyRegistry } from '../authorization/authorization.service'
import { authorizeResourceRequest } from '../shared/guards/request-authorization.service'
import { ViewExtensionController } from './view-extension.controller'

@ResourcePolicy('assistant')
class FixtureViewPolicy {
	resolve() {
		return { resourceId: 'assistant', role: 'visitor', permission: AIPermissionsEnum.CHAT_VIEW }
	}
}

export async function authorizeFixtureView(user: IApiPrincipal) {
	const request = Object.assign(new IncomingMessage(new Socket()), {
		user,
		method: 'GET',
		params: { hostType: 'agent', hostId: 'assistant', slot: AGENT_WORKBENCH_SLOT }
	})
	const reflector = new Reflector()
	const authorization = new AuthorizationService(new ResourcePolicyRegistry(reflector, [new FixtureViewPolicy()]))
	const context = new ExecutionContextHost(
		[request],
		ViewExtensionController,
		ViewExtensionController.prototype.getSlotViews
	)
	await authorizeResourceRequest(context, reflector, authorization)
	jest.spyOn(RequestContext, 'currentRequest').mockReturnValue(request)
	return request
}

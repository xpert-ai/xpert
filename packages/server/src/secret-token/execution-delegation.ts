import type { QueryBus } from '@nestjs/cqrs'
import {
	clientSecretGrantSourceSchema,
	type IApiPrincipal,
	SecretTokenBindingType,
	UserType
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { currentTaskExecution } from '../task-control/task-control.context'
import { AssertUserXpertGrantQuery } from './assert-user-xpert-grant.query'

// Only a host execution can carry the original grant beyond the interactive session.
// The source identifies which access to recheck, never a cached authorization decision.
export function captureExecutionGrant(principal: IApiPrincipal) {
	if (
		principal.clientSecretBindingType !== SecretTokenBindingType.USER_XPERT ||
		!principal.grantSource ||
		!currentTaskExecution()
	)
		return undefined
	return clientSecretGrantSourceSchema.parse(principal.grantSource)
}

export async function assertExecutionGrant(queries: QueryBus) {
	const principal = RequestContext.currentApiPrincipal()
	if (
		principal?.principalType !== 'client_secret' ||
		principal.clientSecretBindingType !== SecretTokenBindingType.USER_XPERT ||
		!principal.clientSecretId ||
		!Number.isFinite(principal.clientSecretExpiresAt?.getTime()) ||
		principal.type !== UserType.USER ||
		!principal.id ||
		principal.id !== principal.requestedUserId ||
		(principal.requestedOrganizationId ?? null) !== RequestContext.getOrganizationId() ||
		principal.resourceScope?.kind !== 'assistant' ||
		!principal.resourceScope.xpertId?.trim() ||
		!principal.grantSource
	)
		throw new Error('Invalid execution delegation')
	await queries.execute(new AssertUserXpertGrantQuery())
}

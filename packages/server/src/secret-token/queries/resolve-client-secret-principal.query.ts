import { Query } from '@nestjs/cqrs'
import type { IApiPrincipal } from '@xpert-ai/contracts'
import type { VerifiedCredentialBinding } from '../verified-credential-binding'

/** Restore the principal of an authenticated credential before RequestContext exists. Grants no resource permissions. */
export class ResolveClientSecretPrincipalQuery extends Query<IApiPrincipal | null> {
	constructor(readonly credential: VerifiedCredentialBinding) {
		super()
	}
}

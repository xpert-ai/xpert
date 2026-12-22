import { BadRequestException, Injectable } from '@nestjs/common'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import type { ApiKeyOptions } from '../api-key/api-key-options.schema'
import { ApiKeyService } from '../api-key/api-key.service'
import { UserService } from '../user/user.service'

/** Internal caller owns the client registration and authorizes issuance. */
@Injectable()
export class ClientApiKeyService {
	constructor(
		private readonly users: UserService,
		private readonly keys: ApiKeyService
	) {}

	async create(clientCode: string, options: ApiKeyOptions = {}) {
		const tenantId = RequestContext.currentTenantId()
		if (!tenantId || !clientCode?.trim() || clientCode.trim() !== clientCode) throw new BadRequestException()
		const user = await this.users.ensureCommunicationUser({
			tenantId,
			thirdPartyId: 'client:' + clientCode,
			username: options.name || clientCode
		})
		return this.keys.create({ ...options, userId: user.id, resourceScope: null })
	}
}

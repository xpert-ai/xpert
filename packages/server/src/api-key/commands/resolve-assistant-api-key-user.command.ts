import { Command } from '@nestjs/cqrs'

/**
 * Resolve the technical user for one Assistant key. Issuance requires authoring access.
 * Legacy authentication uses only persisted key scope and must never provision accounts.
 */
export class ResolveAssistantApiKeyUserCommand extends Command<string | null> {
	constructor(
		readonly input: {
			mode: 'issue' | 'authenticate'
			assistantId: string
			tenantId: string
			organizationId: string | null
		}
	) {
		super()
	}
}

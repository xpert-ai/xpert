import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { UserType, type IUser } from '@xpert-ai/contracts'
import { ManagedQueueIdentityAdapter } from './managed-queue-identity.adapter'
import { ExecutionUserLoader } from '../user/execution-identity/execution-user-loader'
import { ExecutionContextReadyService } from '../user/execution-identity/execution-context-lifecycle.module'
import { ResolveExecutionIdentityCommand } from '../user/execution-identity/resolve-execution-identity.command'
import { ResolveExecutionIdentityHandler } from '../user/execution-identity/resolve-execution-identity.handler'
import type { ResolveUserOrganizationAccessCommand } from '../user-organization/commands/resolve-user-organization-access.command'

export function queueIdentityFixture(
	load = async (id: string, tenantId: string): Promise<IUser> => ({ id, tenantId, type: UserType.USER }),
	waitingForBootstrap = false
) {
	const users = { load: jest.fn(load) }
	const loader = users as unknown as ExecutionUserLoader
	const memberships = {
		execute: ({ input }: ResolveUserOrganizationAccessCommand) => load(input.userId, input.tenantId)
	}
	const resolver = new ResolveExecutionIdentityHandler(loader, memberships as unknown as CommandBus)
	const commands = { execute: jest.fn((command: ResolveExecutionIdentityCommand) => resolver.execute(command)) }
	const readiness = new ExecutionContextReadyService()
	const adapter = new ManagedQueueIdentityAdapter(loader, commands as unknown as CommandBus, readiness, {
		execute: jest.fn()
	} as unknown as QueryBus)
	if (!waitingForBootstrap) readiness.onApplicationBootstrap()
	return { users, commands, adapter, readiness }
}

// Platform actions provision Projects without an Agent invocation. Register the
// host-authorized lifecycle API in the platform registry, not only a scoped one.
import { capabilityMethodFor } from '../../shared/runtime/capability-method'
import { Injectable } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { ProjectProvisioningRuntimeCapability, type ProjectProvisioningApi } from '@xpert-ai/plugin-sdk'
import { RuntimeCapabilityProvider } from '../../shared/runtime/runtime-capability-provider.decorator'
import { EnsureXpertProjectCommand } from '../commands/ensure-project.command'
import { XpertProjectPurgeService } from './project-purge.service'
import { ConversationProjectService } from './conversation-project.service'

const CapabilityMethod = capabilityMethodFor(ProjectProvisioningRuntimeCapability)

@Injectable()
@RuntimeCapabilityProvider(ProjectProvisioningRuntimeCapability)
export class ProjectProvisioningRuntimeService implements ProjectProvisioningApi {
    constructor(
        private readonly commandBus: CommandBus,
        private readonly projects: XpertProjectPurgeService,
        private readonly conversations: ConversationProjectService
    ) {}

    @CapabilityMethod({ access: 'write' })
    ensure(input: Parameters<ProjectProvisioningApi['ensure']>[0]) {
        return this.commandBus.execute(new EnsureXpertProjectCommand(input))
    }

    confirmConversation(input: Parameters<NonNullable<ProjectProvisioningApi['confirmConversation']>>[0]) {
        return this.conversations.confirm(input)
    }

    assertRestorable(input: Parameters<NonNullable<ProjectProvisioningApi['assertRestorable']>>[0]) {
        return this.projects.assertRestorable(input)
    }

    purge(input: Parameters<NonNullable<ProjectProvisioningApi['purge']>>[0]) {
        return this.projects.purge(input)
    }
}

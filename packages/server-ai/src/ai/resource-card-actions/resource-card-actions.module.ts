import { forwardRef, Module } from '@nestjs/common'
import { CqrsModule } from '@nestjs/cqrs'
import { DiscoveryModule, RouterModule } from '@nestjs/core'
import { TypeOrmModule } from '@nestjs/typeorm'
import { ResourceCardActionProviderRegistry } from '@xpert-ai/plugin-sdk'
import { ChatGroupModule } from '../../chat-group/chat-group.module'
import { ChatConversationModule } from '../../chat-conversation/conversation.module'
import { AI_ROUTE_PATH } from '../ai-route'
import { GroupWorkbenchAccessModule } from '../groups/group-workbench-access.module'
import { ResourceCardActionsController } from './actions.controller'
import { ResourceCardActionGateway } from './action-gateway.service'
import { ResourceCardActionReceipt } from './action-receipt.entity'
import { ResourceCardActionReceipts } from './action-receipts.service'
import { ResourceCardReview } from './group-review.service'
import { ResourceCardSource } from './source.service'

/** Owns the ResourceCard server-action transport and dispatch boundary. */
@Module({
    imports: [
        // Imported modules do not inherit AIModule's route prefix.
        RouterModule.register([{ path: AI_ROUTE_PATH, module: ResourceCardActionsModule }]),
        DiscoveryModule,
        CqrsModule,
        TypeOrmModule.forFeature([ResourceCardActionReceipt]),
        forwardRef(() => ChatConversationModule),
        ChatGroupModule,
        GroupWorkbenchAccessModule
    ],
    controllers: [ResourceCardActionsController],
    providers: [
        ResourceCardActionProviderRegistry,
        ResourceCardSource,
        ResourceCardReview,
        ResourceCardActionReceipts,
        ResourceCardActionGateway
    ]
})
export class ResourceCardActionsModule {}

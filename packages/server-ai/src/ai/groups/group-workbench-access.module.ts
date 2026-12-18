import { Module } from '@nestjs/common'
import { ChatGroupModule } from '../../chat-group/chat-group.module'
import { XpertProjectAccessModule } from '../../xpert-project/project-access.module'
import { GroupWorkbenchGuard } from './group-workbench.guard'

/** Shares the published group Workbench scope guard with HTTP adapters and resource actions. */
@Module({
    imports: [ChatGroupModule, XpertProjectAccessModule],
    providers: [GroupWorkbenchGuard],
    exports: [GroupWorkbenchGuard]
})
export class GroupWorkbenchAccessModule {}

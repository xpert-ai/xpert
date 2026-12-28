import { DataSourceModule, TenantModule } from '@xpert-ai/server-core'
import { Module, forwardRef } from '@nestjs/common'
import { CqrsModule } from '@nestjs/cqrs'
import { TypeOrmModule } from '@nestjs/typeorm'
import { Strategies, Validators } from './plugins'
import { XpertTableController } from './xpert-table.controller'
import { XpertTable } from './xpert-table.entity'
import { XpertTableService } from './xpert-table.service'
import { XpertWorkspaceModule } from '../xpert-workspace'
import { QueryHandlers } from './queries/handlers'
import { WorkspaceDatabasesManagementMiddleware } from './plugins/workspace-databases-management'
import { WorkspaceDatabasesManagementService } from './workspace-databases-management.service'

@Module({
    imports: [
        TypeOrmModule.forFeature([XpertTable]),
        TenantModule,
        DataSourceModule,
        CqrsModule,
        forwardRef(() => XpertWorkspaceModule)
    ],
    controllers: [XpertTableController],
    providers: [
        XpertTableService,
        WorkspaceDatabasesManagementService,
        WorkspaceDatabasesManagementMiddleware,
        ...Validators,
        ...Strategies,
        ...QueryHandlers
    ],
    exports: [WorkspaceDatabasesManagementService]
})
export class XpertTableModule {}

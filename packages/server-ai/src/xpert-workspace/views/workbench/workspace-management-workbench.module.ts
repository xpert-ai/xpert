import { forwardRef, Module } from '@nestjs/common'
import { ConnectorModule } from '../../../connector/connector.module'
import { EnvironmentModule } from '../../../environment'
import { KnowledgebaseModule } from '../../../knowledgebase'
import { SkillPackageModule } from '../../../skill-package'
import { XpertModule } from '../../../xpert'
import { XpertTableModule } from '../../../xpert-table'
import { XpertToolsetModule } from '../../../xpert-toolset'
import { WorkspaceManagementWorkbenchViewProvider } from './workspace-management-workbench-view.provider'
import { XpertWorkspaceModule } from '../../workspace.module'

/**
 * Registers the unified workspace management view beside the workspace domain.
 * Resource services remain owned and exported by their respective domain modules.
 */
@Module({
    imports: [
        forwardRef(() => XpertWorkspaceModule),
        forwardRef(() => SkillPackageModule),
        forwardRef(() => XpertToolsetModule),
        forwardRef(() => XpertModule),
        forwardRef(() => XpertTableModule),
        forwardRef(() => EnvironmentModule),
        forwardRef(() => KnowledgebaseModule),
        forwardRef(() => ConnectorModule)
    ],
    providers: [WorkspaceManagementWorkbenchViewProvider],
    exports: [WorkspaceManagementWorkbenchViewProvider]
})
export class WorkspaceManagementWorkbenchModule {}

import { Module } from '@nestjs/common'
import { RouterModule } from '@nestjs/core'
import { CqrsModule } from '@nestjs/cqrs'
import { XpertProjectModule } from '../../xpert-project/project.module'
import { AI_ROUTE_PATH } from '../ai-route'
import { ProjectRuntimeController } from './project-runtime.controller'
import { ProjectSetupRuntimeController } from './project-setup-runtime.controller'

@Module({
    imports: [
        RouterModule.register([{ path: AI_ROUTE_PATH, module: AIProjectsModule }]),
        CqrsModule,
        XpertProjectModule
    ],
    // Register the static /types route before the project lookup by ID.
    controllers: [ProjectSetupRuntimeController, ProjectRuntimeController]
})
export class AIProjectsModule {}

import { AssistantSharingModule } from '../xpert/sharing/sharing.module'
import { ApplicationRoleSharingService } from '../plugin-resource/role-sharing/role-sharing.service'
import { forwardRef, Module } from '@nestjs/common'
import { CqrsModule } from '@nestjs/cqrs'
import { TypeOrmModule } from '@nestjs/typeorm'
import { PluginApplicationInstallation } from '../plugin-resource/plugin-application-installation.entity'
import { XpertAgentModule } from '../xpert-agent/xpert-agent.module'
import { XpertTemplateModule } from '../xpert-template/xpert-template.module'
import { AssistantAppointment } from './assistant-appointment.entity'
import { AssistantAppointmentService } from './assistant-appointment.service'
import { QueryHandlers } from './queries/handlers/index'

@Module({
    imports: [
        CqrsModule,
        AssistantSharingModule,
        forwardRef(() => XpertAgentModule),
        TypeOrmModule.forFeature([AssistantAppointment, PluginApplicationInstallation]),
        XpertTemplateModule
    ],
    providers: [ApplicationRoleSharingService, AssistantAppointmentService, ...QueryHandlers],
    exports: [AssistantAppointmentService, ApplicationRoleSharingService]
})
export class AssistantAppointmentModule {}

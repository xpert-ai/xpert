import { Injectable, Module } from '@nestjs/common'
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { PluginApplicationInstallation } from '../plugin-application-installation.entity'

/** An extra ownership constraint on an already authorized workspace. */
@Injectable()
export class ApplicationWorkspacePolicy {
    constructor(
        @InjectRepository(PluginApplicationInstallation)
        private readonly installations: Repository<PluginApplicationInstallation>
    ) {}

    async allowsPersonalAccess(scope: {
        tenantId: string
        organizationId: string
        workspaceId: string
        userId: string
    }) {
        const { userId, ...workspace } = scope
        const personal = await this.installations.findOneBy({ ...workspace, declaredScope: 'personal' })
        return !personal || personal.ownerUserId === userId
    }
}

@Module({
    imports: [TypeOrmModule.forFeature([PluginApplicationInstallation])],
    providers: [ApplicationWorkspacePolicy],
    exports: [ApplicationWorkspacePolicy]
})
export class ApplicationWorkspacePolicyModule {}

// Serialize with publication until trigger cleanup finishes; cleanup failures never reactivate an Assistant.
import { ConflictException, Logger, NotFoundException } from '@nestjs/common'
import { getErrorMessage } from '@xpert-ai/server-common'
import { CommandBus, CommandHandler, ICommandHandler } from '@nestjs/cqrs'
import { t } from 'i18next'
import { IsNull } from 'typeorm'
import { XpertService } from '../../xpert.service'
import { Xpert } from '../../xpert.entity'
import { assistantSharingLock } from '../../sharing/sharing-lock'
import { XpertArchiveCommand, XpertArchiveReceipt } from '../archive.command'
import { XpertPublishTriggersCommand } from '../publish-triggers.command'

@CommandHandler(XpertArchiveCommand)
export class XpertArchiveHandler implements ICommandHandler<XpertArchiveCommand> {
    private readonly logger = new Logger(XpertArchiveHandler.name)
    constructor(
        private readonly service: XpertService,
        private readonly commands: CommandBus
    ) {}

    async execute({ id }: XpertArchiveCommand): Promise<XpertArchiveReceipt> {
        await this.service.assertCanAuthorById(id)
        const source = await this.service.findOne(id)
        return this.service.repository.manager.transaction(async (manager) => {
            await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [assistantSharingLock(source)])
            const repository = manager.getRepository(Xpert)
            const where = {
                tenantId: source.tenantId,
                organizationId: source.organizationId ?? IsNull(),
                workspaceId: source.workspaceId ?? IsNull(),
                type: source.type,
                ...(source.slug ? { slug: source.slug } : { id: source.id })
            }
            const versions = await repository.find({ where, loadEagerRelations: false })
            if (!versions.some((version) => version.id === id)) throw new NotFoundException()
            if (versions.some((version) => version.options?.pendingPublication)) {
                throw new ConflictException(t('server-ai:Error.XpertPublicationActivationPending'))
            }
            await repository.update(where, { active: false })
            let triggerCleanupComplete = true
            for (const version of versions) {
                if (!version.publishAt || !version.graph) continue
                try {
                    await this.commands.execute(
                        new XpertPublishTriggersCommand(
                            { ...version, active: false, graph: { nodes: [], connections: [] } },
                            { strict: true, previousGraph: version.graph }
                        )
                    )
                } catch (error) {
                    triggerCleanupComplete = false
                    this.logger.warn(
                        `Archived Assistant ${version.id}: trigger cleanup failed: ${getErrorMessage(error)}`
                    )
                }
            }
            return { archived: true, triggerCleanupComplete }
        })
    }
}

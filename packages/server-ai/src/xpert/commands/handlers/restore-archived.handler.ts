// Serialize with archive/publication. Definitions and drafts are never rewritten during restoration.
// Activate triggers before enabling runtime access; failed activation leaves the Assistant archived.
import { ConflictException, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common'
import { CommandBus, CommandHandler, ICommandHandler } from '@nestjs/cqrs'
import { getErrorMessage } from '@xpert-ai/server-common'
import { t } from 'i18next'
import { IsNull } from 'typeorm'
import { Xpert } from '../../xpert.entity'
import { XpertService } from '../../xpert.service'
import { assistantSharingLock } from '../../sharing/sharing-lock'
import { XpertRestoreArchivedCommand } from '../restore-archived.command'
import { XpertPublishTriggersCommand } from '../publish-triggers.command'

@CommandHandler(XpertRestoreArchivedCommand)
export class XpertRestoreArchivedHandler implements ICommandHandler<XpertRestoreArchivedCommand> {
    private readonly logger = new Logger(XpertRestoreArchivedHandler.name)
    constructor(
        private readonly service: XpertService,
        private readonly commands: CommandBus
    ) {}

    async execute({ id }: XpertRestoreArchivedCommand): Promise<{ restored: true }> {
        await this.service.assertCanAuthorById(id)
        const source = await this.service.findOne(id)
        return this.service.repository.manager.transaction(async (manager) => {
            await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [assistantSharingLock(source)])
            const repository = manager.getRepository(Xpert)
            const where = {
                id,
                tenantId: source.tenantId,
                organizationId: source.organizationId ?? IsNull(),
                workspaceId: source.workspaceId ?? IsNull(),
                type: source.type,
                slug: source.slug ?? IsNull()
            }
            const current = await repository.findOne({
                where,
                loadEagerRelations: false,
                lock: { mode: 'pessimistic_write' }
            })
            if (!current) throw new NotFoundException()
            if (!current.latest) throw new ConflictException(t('server-ai:Error.AssistantRestoreLatestOnly'))
            if (current.options?.pendingPublication)
                throw new ConflictException(t('server-ai:Error.XpertPublicationActivationPending'))
            // A duplicate request must not register the same triggers again.
            if (current.active !== false) return { restored: true }
            const published = !!(current.publishAt && current.graph)
            try {
                if (published)
                    await this.commands.execute(
                        new XpertPublishTriggersCommand({ ...current, active: true }, { strict: true })
                    )
                await repository.update(where, { active: true })
            } catch (error) {
                let cleanupComplete = true
                if (published) {
                    try {
                        await this.commands.execute(
                            new XpertPublishTriggersCommand(
                                { ...current, active: false, graph: { nodes: [], connections: [] } },
                                { strict: true, previousGraph: current.graph }
                            )
                        )
                    } catch (cleanupError) {
                        cleanupComplete = false
                        this.logger.warn(`Assistant ${id}: restore cleanup failed: ${getErrorMessage(cleanupError)}`)
                    }
                }
                throw new ServiceUnavailableException({
                    code: 'ASSISTANT_RESTORE_FAILED',
                    message: t('server-ai:Error.AssistantRestoreFailed', { reason: getErrorMessage(error) }),
                    restored: false,
                    triggerCleanupComplete: cleanupComplete
                })
            }
            return { restored: true }
        })
    }
}

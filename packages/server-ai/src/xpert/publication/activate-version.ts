import { ConflictException } from '@nestjs/common'
import { t } from 'i18next'
import { In, IsNull, type EntityManager } from 'typeorm'
import { Xpert } from '../xpert.entity'

type Version = Pick<Xpert, 'id' | 'tenantId' | 'organizationId' | 'workspaceId' | 'type' | 'slug' | 'latest' | 'app'>

/** A rollback must not reopen anonymous chat or copy project grants and channel config from another version. */
export async function activateVersion(manager: EntityManager, target: Version, previous: Version[]) {
    const versions = manager.getRepository<Version>(Xpert)
    const rows = await versions.find({
        where: {
            tenantId: target.tenantId,
            organizationId: target.organizationId ?? IsNull(),
            workspaceId: target.workspaceId ?? IsNull(),
            type: target.type,
            slug: target.slug
        },
        select: ['id', 'latest', 'app'],
        order: { id: 'ASC' },
        loadEagerRelations: false,
        lock: { mode: 'pessimistic_write' }
    })
    const next = rows.find((row) => row.id === target.id)
    const active = rows.filter((row) => row.latest)
    const expected = new Set(previous.map((row) => row.id))
    if (!next || next.latest || expected.size !== active.length || active.some((row) => !expected.has(row.id))) {
        throw new ConflictException(t('server-ai:Error.XpertPublicationStale'))
    }
    if (active.length) await versions.update({ id: In([...expected]) }, { latest: false })
    const keepRestricted = active.some((row) => row.app?.publicWorkbenchOnly === true)
    await versions.update(next.id, {
        latest: true,
        ...(keepRestricted && !next.app?.publicWorkbenchOnly && { app: { ...next.app, publicWorkbenchOnly: true } })
    })
}

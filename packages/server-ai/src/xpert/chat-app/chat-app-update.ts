import { createHash } from 'node:crypto'
import { draftRevision } from '../shared/draft-revision'
import { BadRequestException, ConflictException } from '@nestjs/common'
import type { TChatApp } from '@xpert-ai/contracts'
import { t } from 'i18next'
import { IsNull, Raw, type Repository } from 'typeorm'
import type { Xpert } from '../xpert.entity'

export type AppSnapshot = Pick<
    Xpert,
    | 'id'
    | 'tenantId'
    | 'organizationId'
    | 'workspaceId'
    | 'businessAreaId'
    | 'app'
    | 'updatedAt'
    | 'updatedById'
    | 'deletedAt'
    | 'latest'
>

function stale(): never {
    throw new ConflictException(t('server-ai:Error.AssistantConfigurationStale'))
}

type WebSettings = Pick<Xpert, 'id' | 'updatedAt' | 'draft' | 'graph' | 'app' | 'latest'>

/** A web edit must detect policy changes even if an older client restored the same timestamp. */
export function chatAppRevision(row: WebSettings) {
    return createHash('sha256')
        .update(JSON.stringify([row.id, draftRevision(row), row.latest, row.app]))
        .digest('hex')
}

export function checkChatAppRevision(row: WebSettings, expected: string) {
    if (chatAppRevision(row) !== expected) stale()
}

/** Existing clients may still edit unrelated fields, but may not silently change the display policy. */
export function checkChatAppUpdate(current: Pick<AppSnapshot, 'updatedAt' | 'app'>, next: TChatApp, ifMatch?: string) {
    if (!next || (next.publicWorkbenchOnly !== undefined && typeof next.publicWorkbenchOnly !== 'boolean'))
        throw new BadRequestException()
    if (ifMatch !== undefined) {
        if (ifMatch !== `"${current.updatedAt.toISOString()}/${current.app?.publicWorkbenchOnly === true}"`) stale()
    } else if (!!current.app?.publicWorkbenchOnly !== !!next.publicWorkbenchOnly) stale()
}

/** The web editor and the remote settings view can save concurrently. Match the read JSON in the write. */
export async function writeChatApp(
    repository: Repository<AppSnapshot>,
    current: AppSnapshot,
    app: TChatApp,
    updatedById: string
) {
    const match =
        current.app == null
            ? IsNull()
            : Raw((column) => `CAST(${column} AS jsonb) = CAST(:appAtRead AS jsonb)`, {
                  appAtRead: JSON.stringify(current.app)
              })
    const { affected } = await repository.update(
        {
            id: current.id,
            tenantId: current.tenantId,
            organizationId: current.organizationId ?? IsNull(),
            workspaceId: current.workspaceId ?? IsNull(),
            businessAreaId: current.businessAreaId ?? IsNull(),
            deletedAt: IsNull(),
            latest: current.latest ?? IsNull(),
            app: match
        },
        { app, updatedById }
    )
    if (affected !== 1) stale()
}

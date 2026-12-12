import { createHash } from 'node:crypto'
import { ConflictException } from '@nestjs/common'
import { t } from 'i18next'
import type { Xpert } from '../xpert.entity'

type Snapshot = Pick<Xpert, 'updatedAt' | 'draft' | 'graph'>
export function draftRevision(row: Snapshot) {
    return createHash('sha256')
        .update(JSON.stringify([row.updatedAt, row.draft, row.graph]))
        .digest('hex')
}

export function checkDraftRevision(row: Snapshot, expected: string) {
    if (!row || draftRevision(row) !== expected)
        throw new ConflictException(t('server-ai:Error.AssistantConfigurationStale'))
}

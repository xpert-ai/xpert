import { ConflictException, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import type { IKnowledgebase, KnowledgebaseParserConfig } from '@xpert-ai/contracts'
import { t } from 'i18next'
import { isDeepStrictEqual } from 'node:util'
import { EntityManager, Repository } from 'typeorm'
import { Knowledgebase } from '../persistence/knowledgebase.entity'
import { KnowledgebaseService } from './knowledgebase.service'

type LibraryScope = { tenantId: string; organizationId: string; workspaceId?: string }
export type ApplicationParserUpdate = {
    id: string
    previous?: KnowledgebaseParserConfig | null
    next: KnowledgebaseParserConfig
}
type PreparedUpdate = Awaited<ReturnType<KnowledgebaseService['prepareApplicationParser']>>

function conflict() {
    return new ConflictException(t('server-ai:Error.ApplicationSetupConflict'))
}

@Injectable()
export class KnowledgebaseApplicationService {
    constructor(
        @InjectRepository(Knowledgebase) private readonly libraries: Repository<Knowledgebase>,
        private readonly knowledgebases: KnowledgebaseService
    ) {}

    find(where: LibraryScope & { id: string }) {
        return this.libraries.findOne({ where, select: { id: true, parserConfig: true } })
    }

    exists(where: LibraryScope & { id: string }) {
        return this.libraries.exists({ where })
    }

    async create(scope: LibraryScope, installationId: string, input: Partial<IKnowledgebase> & { name: string }) {
        const { tenantId, organizationId, workspaceId } = scope
        const { name } = input
        const existing = await this.libraries.findOne({
            where: { tenantId, organizationId, name },
            select: { id: true }
        })
        return this.knowledgebases.create({
            ...input,
            workspaceId,
            name: existing ? `${name} (${installationId})` : name
        })
    }

    delete(id: string) {
        return this.knowledgebases.delete(id)
    }

    // Validate using the ordinary management and parser policies before taking write locks.
    async prepare(updates: ApplicationParserUpdate[]) {
        const prepared: PreparedUpdate[] = []
        for (const { id, previous, next } of updates) {
            const change = await this.knowledgebases.prepareApplicationParser(id, next)
            if (!isDeepStrictEqual(change.previous, previous)) throw conflict()
            prepared.push(change)
        }
        return prepared.sort((a, b) => a.id.localeCompare(b.id))
    }

    async commit(manager: EntityManager, scope: LibraryScope, updates: PreparedUpdate[]) {
        const { tenantId, organizationId, workspaceId } = scope
        if (!tenantId || !organizationId || !workspaceId) throw conflict()
        const libraries = manager.getRepository(Knowledgebase)
        for (const { id, previous, previousStructure, updatedAt, parserConfig, structure, updatedById } of updates) {
            const current = await libraries.findOne({
                where: { id, tenantId, organizationId, workspaceId },
                select: { id: true, parserConfig: true, structure: true, updatedAt: true },
                lock: { mode: 'pessimistic_write' }
            })
            if (
                !current ||
                !isDeepStrictEqual(current.parserConfig, previous) ||
                current.structure !== previousStructure ||
                !isDeepStrictEqual(current.updatedAt, updatedAt)
            )
                throw conflict()
            await libraries.save({ id, parserConfig, structure, updatedById })
        }
    }
}

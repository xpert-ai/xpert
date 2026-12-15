import { QueryBus } from '@nestjs/cqrs'
import { AiModelTypeEnum } from '@xpert-ai/contracts'
import { FindCopilotModelsQuery } from '../../copilot/queries/index'
import type { CopilotWithProviderDto } from '../../copilot/dto'
import { BadRequestException, Injectable } from '@nestjs/common'
import { z } from 'zod'
import { XpertService } from '../xpert.service'
import type { Xpert } from '../xpert.entity'
import { revision } from '../assistant-settings/settings.schema'
import { editableDraft } from '../assistant-settings/projection'
import { checkDraftRevision, draftRevision } from '../shared/draft-revision'
import { candidate, DslError, exportDsl } from './dsl'

/** Draft revision and complete editable YAML. Validation is the default and applying changes is explicit. */
export const edit = z
    .object({ revision, dslYaml: z.string().min(1).max(512000), apply: z.boolean().default(false) })
    .strict()

/** Shared validation and save path for Settings and advanced tools. Callers must authorize the target first. */
@Injectable()
export class AssistantDslService {
    constructor(
        private readonly xperts: XpertService,
        private readonly queries: QueryBus
    ) {}

    /** Return the editable projection together with its concurrency token and pending publication state. */
    read(row: Xpert) {
        return {
            revision: draftRevision(row),
            dslYaml: exportDsl(editableDraft(row)),
            pending: !!row.options?.pendingPublication
        }
    }

    /**
     * Validate against the supplied revision and save only a valid, changed draft when apply is true.
     * Reload after a revision conflict. Reusing old YAML could overwrite another editor's changes.
     */
    async edit(row: Xpert, raw: unknown) {
        const input = edit.parse(raw)
        checkDraftRevision(row, input.revision)
        if (row.options?.pendingPublication) throw new BadRequestException('Resume publication first')
        const source = editableDraft(row)
        try {
            const { draft, changes, models } = candidate(source, input.dslYaml)
            if (models.length) {
                const available = await this.queries.execute<FindCopilotModelsQuery, CopilotWithProviderDto[]>(
                    new FindCopilotModelsQuery(AiModelTypeEnum.LLM)
                )
                for (const { node, copilotId, model } of models) {
                    if (
                        !available.some(
                            (c) => c.id === copilotId && c.providerWithModels?.models?.some((m) => m.model === model)
                        )
                    ) {
                        throw new DslError('Unavailable LLM for ' + node)
                    }
                }
            }
            const issues = await this.xperts.validate(draft, {
                tenantId: row.tenantId,
                organizationId: row.organizationId,
                xpertId: row.id,
                creatorId: row.createdById
            })
            const diagnostics = issues
                .filter((c) => c.level === 'error')
                .map((c) => [c.node, c.field, c.ruleCode].filter(Boolean).join(' · '))
            if (diagnostics.length) return { valid: false, diagnostics, changes, revision: input.revision }
            const applied = !!(input.apply && changes.length)
            const revision = applied ? await this.xperts.saveSettingsDraft(row, draft, input.revision) : input.revision
            return { valid: true, applied, changes, revision, diagnostics: [] }
        } catch (error) {
            if (!(error instanceof DslError || error instanceof BadRequestException)) throw error
            return { valid: false, revision: input.revision, diagnostics: [error.message], changes: [] }
        }
    }
}

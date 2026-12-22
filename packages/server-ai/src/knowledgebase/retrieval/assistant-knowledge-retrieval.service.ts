import { Injectable } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { UserType } from '@xpert-ai/contracts'
import { isPublicVisitorSession } from '@xpert-ai/server-core'
import type { AssistantRuntimeCredential } from '../../xpert/shared/assistant-runtime-credential'
import { FindOneOptions, Repository, SelectQueryBuilder } from 'typeorm'
import { applyAssistantRuntimeCredential } from '../../xpert/shared/index'
import { GetAccessiblePublishedXpertQuery } from '../../xpert/published-agent/get-accessible-published-xpert.query'
import { publishedAgentDelegation } from '../../xpert/published-agent/with-published-agent'
import { Xpert } from '../../xpert/xpert.entity'
import {
    knowledgebaseAccessDenied,
    ORGANIZATION_SHARED_LIBRARY_PERMISSIONS
} from '../access/knowledgebase-access-policy'
import { Knowledgebase } from '../persistence/knowledgebase.entity'
import { appPlatformKnowledgeIds } from '../runtime/app-platform-knowledge-access'
import { KnowledgeResourceAccessService } from '../runtime/knowledge-resource-access.service'

type SearchScope = { tenantId?: string; organizationId?: string; xpertId?: string }

@Injectable()
export class AssistantKnowledgeRetrievalService {
    constructor(
        @InjectRepository(Knowledgebase) private readonly libraries: Repository<Knowledgebase>,
        private readonly resources: KnowledgeResourceAccessService,
        private readonly queries: QueryBus
    ) {}

    async findPublicBound(
        ids: string[],
        scope: SearchScope,
        options?: Pick<FindOneOptions<Knowledgebase>, 'select' | 'relations'>
    ): Promise<Knowledgebase[]> {
        const visitor = RequestContext.currentApiPrincipal()
        const delegation = publishedAgentDelegation()
        if (
            !isPublicVisitorSession(visitor) ||
            visitor.type !== UserType.COMMUNICATION ||
            visitor.isActive === false ||
            !visitor.id ||
            !visitor.clientSecretId ||
            !visitor.tenantId ||
            visitor.tenantId !== RequestContext.currentTenantId() ||
            visitor.resourceScope?.kind !== 'assistant' ||
            !visitor.resourceScope.xpertId?.trim() ||
            !ids?.length ||
            (scope.tenantId != null && scope.tenantId !== visitor.tenantId)
        )
            throw knowledgebaseAccessDenied()

        const assistantId = visitor.resourceScope.xpertId
        if (
            (scope.xpertId != null && scope.xpertId !== assistantId) ||
            (delegation && (delegation.requesterXpertId !== assistantId || delegation.xpertId !== assistantId))
        )
            throw knowledgebaseAccessDenied()

        // Public execution consumes only the current publication's dependencies.
        // It does not acquire the owner's identity or authoring workspace permissions.
        const binding = this.libraries.manager
            .createQueryBuilder(Xpert, 'xpert')
            .where('xpert.id = :publicAssistantId AND xpert."tenantId" = :publicTenantId', {
                publicAssistantId: assistantId,
                publicTenantId: visitor.tenantId
            })
            .andWhere('xpert."organizationId" IS NOT DISTINCT FROM :publicOrganizationId', {
                publicOrganizationId: visitor.requestedOrganizationId ?? null
            })
            .andWhere('xpert.latest = true AND xpert.active IS DISTINCT FROM false')
            .andWhere('xpert."publishAt" IS NOT NULL AND xpert."deletedAt" IS NULL')
            .andWhere(`COALESCE(xpert.app::jsonb ->> 'enabled', 'false') = 'true'`)
            .andWhere(`COALESCE(xpert.app::jsonb ->> 'public', 'false') = 'true'`)
            .andWhere(`EXISTS (SELECT 1 FROM xpert_workspace public_workspace
                WHERE public_workspace.id = xpert."workspaceId"
                  AND public_workspace."tenantId" = xpert."tenantId"
                  AND public_workspace."organizationId" IS NOT DISTINCT FROM xpert."organizationId"
                  AND public_workspace.status IS DISTINCT FROM 'archived')`)
        return this.findLibraries(binding, 'xpert', ids, scope, options)
    }

    async findBound(
        credential: AssistantRuntimeCredential,
        ids: string[],
        scope: SearchScope,
        options?: Pick<FindOneOptions<Knowledgebase>, 'select' | 'relations'>
    ): Promise<Knowledgebase[]> {
        const delegation = publishedAgentDelegation()
        if (
            credential.allowed === false ||
            !ids?.length ||
            credential.tenantId !== RequestContext.currentTenantId() ||
            (scope.tenantId != null && scope.tenantId !== credential.tenantId) ||
            (delegation && delegation.requesterXpertId !== credential.assistantId)
        ) {
            throw knowledgebaseAccessDenied()
        }

        const targetId = delegation?.xpertId ?? credential.assistantId
        if (scope.xpertId != null && scope.xpertId !== targetId) throw knowledgebaseAccessDenied()

        // Publication records both agent attachments and workflow retrieval nodes in xpert.knowledgebases.
        const binding = applyAssistantRuntimeCredential(
            this.libraries.manager.createQueryBuilder(Xpert, 'xpert'),
            credential
        )
        let owner = 'xpert'
        if (targetId !== credential.assistantId) {
            // Only the server's delegation can select a child. Recheck its live resource access on every read.
            const target = await this.queries.execute(new GetAccessiblePublishedXpertQuery(targetId))
            owner = 'target'
            binding.innerJoin(
                Xpert,
                owner,
                `target.id = :targetId AND target."publishAt" IS NOT NULL
                AND target."workspaceId" IS NOT DISTINCT FROM :targetWorkspaceId
                AND target."tenantId" = xpert."tenantId"
                AND target."organizationId" IS NOT DISTINCT FROM xpert."organizationId"`,
                { targetId: target.id, targetWorkspaceId: target.workspaceId ?? null }
            )
        }
        return this.findLibraries(binding, owner, ids, scope, options)
    }

    private async findLibraries(
        binding: SelectQueryBuilder<Xpert>,
        owner: string,
        ids: string[],
        scope: SearchScope,
        options?: Pick<FindOneOptions<Knowledgebase>, 'select' | 'relations'>
    ): Promise<Knowledgebase[]> {
        binding
            .innerJoin(`${owner}.knowledgebases`, 'bound')
            .select('bound.id')
            .andWhere(
                `(bound."workspaceId" = ${owner}."workspaceId" OR
                (bound."workspaceId" IS NOT NULL AND bound."organizationId" IS NOT NULL
                 AND bound.permission IN (:...sharedPermissions)))`,
                {
                    sharedPermissions: ORGANIZATION_SHARED_LIBRARY_PERMISSIONS
                }
            )
            .andWhere('bound."tenantId" = xpert."tenantId"')
            .andWhere('bound."organizationId" IS NOT DISTINCT FROM xpert."organizationId"')
        if (scope.organizationId != null) {
            binding.andWhere('xpert."organizationId" = :retrievalOrganization', {
                retrievalOrganization: scope.organizationId
            })
        }
        const requested = [...new Set(ids)]
        const rows = await this.libraries
            .createQueryBuilder('kb')
            .setFindOptions({ select: options?.select, relations: options?.relations })
            .addSelect(['kb.id', 'kb.resourceRef'])
            .where('kb.id IN (:...requested)', { requested })
            .andWhere(`kb.id IN (${binding.getQuery()})`, binding.getParameters())
            .getMany()

        if (rows.length !== requested.length) throw knowledgebaseAccessDenied()
        const managed = await appPlatformKnowledgeIds(this.libraries.manager)
        for (const row of rows) {
            if (row.resourceRef) await this.resources.authorizeReference(row.resourceRef, 'read')
            else if (managed && !managed.includes(row.id)) throw knowledgebaseAccessDenied()
        }
        return rows
    }
}

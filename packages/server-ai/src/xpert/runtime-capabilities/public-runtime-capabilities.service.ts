// Public discovery reads only resources selected by the live published graph.
// It does not grant workspace browsing or inherit the Assistant owner's identity.
import { ForbiddenException, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Brackets, Repository } from 'typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { isPublicVisitorSession } from '@xpert-ai/server-core'
import { SkillPackage } from '../../skill-package/skill-package.entity'
import { PublishedXpertAccessService } from '../published-access/index'
import type { Xpert } from '../xpert.entity'

export type PublishedSkillSelection = {
    skillIds: Set<string>
    repositoryDefaults: Array<{ repositoryId: string; disabledSkillIds: Set<string> }>
}

@Injectable()
export class PublicRuntimeCapabilitiesService {
    constructor(
        private readonly published: PublishedXpertAccessService,
        @InjectRepository(SkillPackage) private readonly skills: Repository<SkillPackage>
    ) {}

    async resolveAssistant(assistantId: string | undefined) {
        const principal = RequestContext.currentApiPrincipal()
        if (!isPublicVisitorSession(principal)) return null
        if (
            !assistantId ||
            principal.resourceScope?.kind !== 'assistant' ||
            principal.resourceScope.xpertId !== assistantId
        )
            throw new ForbiddenException()
        return this.published.getAccessiblePublishedXpert(assistantId, { relations: ['agent'] })
    }

    async findSkills(xpert: Xpert, selection: PublishedSkillSelection): Promise<SkillPackage[]> {
        if (!xpert.workspaceId || (!selection.skillIds.size && !selection.repositoryDefaults.length)) return []
        return this.skills
            .createQueryBuilder('skill')
            .leftJoinAndSelect('skill.skillIndex', 'skillIndex')
            .leftJoinAndSelect('skillIndex.repository', 'repository')
            .select([
                'skill.id',
                'skill.workspaceId',
                'skill.name',
                'skill.metadata',
                'skill.sharedSkillId',
                'skill.runtimeResourceOnly',
                'skillIndex.id',
                'skillIndex.name',
                'skillIndex.skillId',
                'skillIndex.description',
                'skillIndex.repositoryId',
                'repository.id',
                'repository.name',
                'repository.provider'
            ])
            .where('skill."tenantId" = :tenantId AND skill."organizationId" IS NOT DISTINCT FROM :organizationId', {
                tenantId: xpert.tenantId,
                organizationId: xpert.organizationId ?? null
            })
            .andWhere('skill."workspaceId" = :workspaceId AND skill."deletedAt" IS NULL', {
                workspaceId: xpert.workspaceId
            })
            .andWhere(
                new Brackets((query) => {
                    query.where('1 = 0')
                    if (selection.skillIds.size)
                        query.orWhere('skill.id IN (:...selectedSkills)', { selectedSkills: [...selection.skillIds] })
                    selection.repositoryDefaults.forEach((repository, index) => {
                        query.orWhere(
                            new Brackets((selected) => {
                                selected.where(`"skillIndex"."repositoryId" = :repository${index}`, {
                                    [`repository${index}`]: repository.repositoryId
                                })
                                if (repository.disabledSkillIds.size)
                                    selected.andWhere(`skill.id NOT IN (:...disabled${index})`, {
                                        [`disabled${index}`]: [...repository.disabledSkillIds]
                                    })
                            })
                        )
                    })
                })
            )
            .getMany()
    }
}

import { ConflictException } from '@nestjs/common'
import { LanguagesEnum, resolveI18nText } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import type { Repository } from 'typeorm'
import type { Knowledgebase } from '../../knowledgebase/persistence/knowledgebase.entity'
import type { XpertService } from '../../xpert/xpert.service'

export function localized(value: unknown, fallback: string) {
    return resolveI18nText(value, RequestContext.getLanguageCode()) ?? fallback
}

export function requireResourceId(id: string | undefined, resource: string): string {
    if (!id) {
        throw new Error(`Created ${resource} did not return an id`)
    }
    return id
}

export function requestLanguage(): LanguagesEnum {
    const language = RequestContext.getLanguageCode()
    return language?.toLowerCase().startsWith('zh') ? LanguagesEnum.SimplifiedChinese : LanguagesEnum.English
}

export async function uniqueKnowledgebaseName(
    knowledgebaseRepo: Repository<Knowledgebase>,
    baseName: string,
    installationId: string
) {
    const tenantId = RequestContext.currentTenantId()
    const organizationId = RequestContext.getOrganizationId()
    const existing = await knowledgebaseRepo.findOne({ where: { tenantId, organizationId, name: baseName } })
    return existing ? `${baseName} (${installationId})` : baseName
}

export async function uniqueAssistantName(
    xpertService: Pick<XpertService, 'validateName'>,
    appName: string,
    organizationId?: string | null
) {
    const normalizedAppName = appName
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '')
    const organizationSuffix = organizationId?.replace(/-/g, '').slice(0, 8) ?? 'organization'
    const baseName = `${normalizedAppName || 'app'}-studio-${organizationSuffix}`
    if (await xpertService.validateName(baseName)) {
        return baseName
    }
    for (let suffix = 2; suffix <= 100; suffix++) {
        const candidate = `${baseName}-${suffix}`
        if (await xpertService.validateName(candidate)) {
            return candidate
        }
    }
    throw new ConflictException('application_assistant_name_conflict')
}

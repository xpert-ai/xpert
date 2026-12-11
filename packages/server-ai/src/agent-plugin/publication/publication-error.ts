import { ConflictException } from '@nestjs/common'
import { t } from 'i18next'

export function publicationError(code: string, issues?: import('@xpert-ai/contracts').AgentPluginAuthoringIssue[]) {
    return new ConflictException({
        code,
        ...(issues ? { issues } : {}),
        message: t('server-ai:Error.PipelinePublicationConflict', {
            code,
            defaultValue:
                'Pipeline publication could not complete ({{code}}). Inspect the receipt or correct the package before retrying.'
        })
    })
}

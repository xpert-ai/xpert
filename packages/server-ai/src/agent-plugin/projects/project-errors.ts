import { ConflictException } from '@nestjs/common'
import { t } from 'i18next'

export function projectAppConflict(code: string) {
    return new ConflictException({
        code,
        message: t('server-ai:Error.AgentProjectContractConflict', {
            code,
            defaultValue:
                'Project application cannot continue ({{code}}). Check plugin availability, pipeline configuration and execution state.'
        })
    })
}

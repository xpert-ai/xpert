import { ConflictException } from '@nestjs/common'
import type { ProjectPipelineOutputRejection } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'

class ProjectAppConflict extends ConflictException implements ProjectPipelineOutputRejection {
    readonly kind = 'pipeline_output_rejected' as const
    constructor(readonly code: string) {
        super({
            code,
            message: t('server-ai:Error.AgentProjectContractConflict', {
                code,
                defaultValue:
                    'Project application cannot continue ({{code}}). Check plugin availability, pipeline configuration and execution state.'
            })
        })
    }
}
export function projectAppConflict(code: string) {
    return new ProjectAppConflict(code)
}

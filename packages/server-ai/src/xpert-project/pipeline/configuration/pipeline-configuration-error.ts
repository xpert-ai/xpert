import { BadRequestException } from '@nestjs/common'
import type { AgentPluginAuthoringIssue } from '@xpert-ai/contracts'
import { t } from 'i18next'

/** Preflight rejection is definitive: no binding has been written at this boundary. */
export function pipelineConfigurationError(code: string, issues: AgentPluginAuthoringIssue[]) {
    return new BadRequestException({
        code,
        outcome: 'not_applied',
        message: t('server-ai:Error.ProjectPipelineConfigurationInvalid'),
        issues
    })
}

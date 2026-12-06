import type { ProjectPipelineContext } from '@xpert-ai/plugin-sdk'
import { pipelineIdentity } from '../persistence/pipeline-identity'

/** The operation, rather than a model-selected name or conversation search, owns its summary. */
export const pipelineAssistantTaskId = (context: ProjectPipelineContext, operationId: string) =>
    pipelineIdentity(context, 'assistant-summary', operationId)

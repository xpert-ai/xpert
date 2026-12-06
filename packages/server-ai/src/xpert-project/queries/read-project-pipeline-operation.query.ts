import { Query } from '@nestjs/cqrs'
import type { ProjectPipelineOperationReceipt } from '@xpert-ai/contracts'
import type {
    ProjectPipelineAssistantContext,
    ProjectPipelineContext,
    ProjectPipelineOperationContext
} from '@xpert-ai/plugin-sdk'

export interface ProjectPipelineOperationRecord {
    id: string
    nodeKey: string
    context: ProjectPipelineOperationContext
    executor: ProjectPipelineAssistantContext['executor'] | null
    receipt: ProjectPipelineOperationReceipt | null
    active: boolean
}

/** Read persisted operation context and results under current Project access, including historical runs. */
export class ReadProjectPipelineOperationQuery extends Query<ProjectPipelineOperationRecord> {
    constructor(
        readonly context: ProjectPipelineContext,
        readonly operationId: string,
        readonly mode: 'read' | 'edit' = 'read'
    ) {
        super()
    }
}

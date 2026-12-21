import type { PipelineConditionDetail } from '../pipeline/events/pipeline-condition-reader'
import { Query } from '@nestjs/cqrs'
import type {
    ConversationResourceCard,
    ProjectPipelineLifecycleEvent,
    ProjectPipelineOutputReference,
    ProjectPipelineJsonValue
} from '@xpert-ai/contracts'
export interface PipelineResultSelection {
    instanceId: string
    roundId?: string
    eventId?: string
    offset?: number
    limit?: number
    outputKey?: string
    presentKeys?: string[]
}
export interface PipelineResultView {
    instanceId: string
    title: string
    runId: string
    roundId: string
    generation: number
    runState: string
    roundState: string
    currentRoundId: string
    event?: ProjectPipelineLifecycleEvent
    outputs: ProjectPipelineOutputReference[]
    nextOffset: number | null
    value?: ProjectPipelineJsonValue
    valueUnavailable?: string
    conditions: Array<{ code: string; nodeInstanceId: string; attentionId: string; detail?: PipelineConditionDetail }>
    cards: ConversationResourceCard[]
    presentationUnavailable: string[]
}
/** Reads committed Pipeline facts under the current actor; presentation never collects or accepts work. */
export class ReadPipelineResultQuery extends Query<PipelineResultView> {
    constructor(
        readonly projectId: string,
        readonly selection: PipelineResultSelection,
        readonly presentOperationId?: string
    ) {
        super()
    }
}

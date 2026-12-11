import { z } from 'zod/v3'
import { projectPipelineEvidenceRefSchema } from './runtime.schema'

/** A committed output of a particular operation, round and input generation. */
export const projectPipelineOutputReferenceSchema = z
  .object({
    key: z.string().min(1),
    nodeInstanceId: z.string().uuid(),
    nodeKey: z.string().min(1),
    operationId: z.string().uuid(),
    port: z.string().min(1),
    evidence: projectPipelineEvidenceRefSchema
  })
  .strict()
export type ProjectPipelineOutputReference = Omit<
  Required<z.output<typeof projectPipelineOutputReferenceSchema>>,
  'evidence'
> & {
  evidence: Omit<Required<z.output<typeof projectPipelineEvidenceRefSchema>>, 'producerOperationId'> & {
    producerOperationId?: string
  }
}

/** Facts are bounded data; they confer neither execution authority nor human approval. */
export const projectPipelineLifecycleEventSchema = z
  .object({
    version: z.literal(1),
    eventId: z.string().uuid(),
    kind: z.enum([
      /** A persisted condition that requires attention, with its uncertainty preserved. */
      'pipeline.error',
      /** A round or run ended; outcome and runTerminal determine its business meaning. */
      'pipeline.ended'
    ]),
    occurredAt: z.string().datetime(),
    instanceRevision: z.number().int().nonnegative(),
    projectId: z.string().uuid(),
    instanceId: z.string().uuid(),
    runId: z.string().uuid(),
    roundId: z.string().uuid(),
    generation: z.number().int().positive(),
    inputDigest: z.string(),
    runState: z.string(),
    roundState: z.string(),
    runTerminal: z.boolean(),
    outcome: z.string().max(200).optional(),
    condition: z.string().max(200).optional(),
    nodeInstanceId: z.string().uuid().optional(),
    operationId: z.string().uuid().optional(),
    attempt: z.number().int().positive().optional(),
    errorCode: z.string().max(200).optional(),
    attentionRefs: z.array(z.string().uuid()).max(20),
    outputRefs: z.array(projectPipelineOutputReferenceSchema).max(20),
    moreOutputs: z.boolean()
  })
  .strict()
export type ProjectPipelineLifecycleEvent = Omit<z.output<typeof projectPipelineLifecycleEventSchema>, 'outputRefs'> & {
  outputRefs: ProjectPipelineOutputReference[]
}
export function parseProjectPipelineLifecycleEvent(value: unknown): ProjectPipelineLifecycleEvent {
  return projectPipelineLifecycleEventSchema.parse(value) as ProjectPipelineLifecycleEvent
}

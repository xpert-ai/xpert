import { z } from 'zod/v3'
import {
    agentProjectFileNameSchema,
    agentProjectAppReferenceSchema,
    agentPipelineTemplateReferenceSchema,
    projectPipelineWorkContextSchema
} from '@xpert-ai/contracts'

const projectFileHash = z.string().regex(/^[a-f0-9]{64}$/)

export const projectStageArtifactSchema = z
    .object({
        artifactId: z.string().uuid(),
        versionId: z.string().uuid(),
        fileName: agentProjectFileNameSchema,
        sha256: projectFileHash,
        size: z.number().int().nonnegative().safe(),
        mimeType: z.string().min(1).max(120)
    })
    .strict()
/** Host-generated evidence from formal task acceptance, never an executor-authored manifest. */
export const projectStageEvidenceSchema = z
    .object({
        schemaVersion: z.literal(1),
        app: z.union([agentProjectAppReferenceSchema, agentPipelineTemplateReferenceSchema]),
        stage: z.string().min(1).max(160),
        work: projectPipelineWorkContextSchema,
        taskId: z.string().uuid(),
        taskRevision: z.number().int(),
        decisionId: z.string().uuid(),
        reviewExecutionId: z.string().uuid().nullable(),
        previousDigest: projectFileHash.nullable(),
        artifacts: z.array(projectStageArtifactSchema).min(1).max(30)
    })
    .strict()
export type ProjectStageEvidence = z.output<typeof projectStageEvidenceSchema>

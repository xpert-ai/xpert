import { AGENT_PROJECT_ADAPTERS as refs, type ProjectPipelineExtensionDescriptor } from '@xpert-ai/contracts'
import { projectApprovalOutcomes } from './project-approval.constants'

/** Fixed host operations; a portable package cannot register or shadow runtime handlers. */
export const agentProjectDescriptors: ProjectPipelineExtensionDescriptor[] = [
    { kind: 'schema', ref: refs.subjectSchema },
    { kind: 'schema', ref: refs.evidenceSchema },
    { kind: 'subject', ref: refs.subject, outputSchemaRef: refs.subjectSchema },
    { kind: 'completion', ref: refs.completion },
    { kind: 'policy', ref: refs.approval, outcomes: [...projectApprovalOutcomes] },
    ...[refs.initialOperation, refs.operation].map(
        (ref): ProjectPipelineExtensionDescriptor => ({
            kind: 'operation',
            ref,
            effects: 'isolated_write',
            idempotency: 'keyed_receipt',
            retry: 'after_confirmed_failure',
            requiredCapabilities: [],
            inputs: {
                requirement: { schemaRef: refs.subjectSchema, cardinality: 'one' },
                ...(ref === refs.operation
                    ? { previous: { schemaRef: refs.evidenceSchema, cardinality: 'one' as const } }
                    : {})
            },
            outputs: { result: refs.evidenceSchema }
        })
    )
]

import { randomUUID } from 'node:crypto'
import { projectPipelineBindingSchema, projectPipelineDefinitionSchema } from '@xpert-ai/contracts'
import type { ProjectPipelineResponsibilityContext } from '@xpert-ai/plugin-sdk'

export function participantsFixture() {
    const assistantId = randomUUID()
    const context = {
        projectId: randomUUID(),
        actor: { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() }
    }
    const definition = projectPipelineDefinitionSchema.parse({
        key: 'participants',
        version: '1.0.0',
        title: 'Generic responsibilities',
        executionAuthority: 'platform',
        projectTypes: [{ applicationKey: 'platform', projectTypeKey: 'general' }],
        subjectResolverRef: 'neutral.subject@1',
        topology: { source: 'definition' },
        roles: [
            { key: 'author', allowedKinds: ['assistant'] },
            { key: 'reviewer', allowedKinds: ['human'] },
            { key: 'runner', allowedKinds: ['service'] }
        ],
        lanes: [
            { key: 'author', roleKey: 'author', label: 'Human-sounding label', order: 0 },
            { key: 'reviewer', roleKey: 'reviewer', label: 'Assistant-sounding label', order: 1 },
            { key: 'runner', roleKey: 'runner', label: 'Runner', order: 2 }
        ],
        stages: [{ key: 'work', label: 'Work', order: 0 }],
        nodes: [
            {
                key: 'author',
                kind: 'work',
                stageKey: 'work',
                laneKey: 'author',
                executorSlot: 'writer',
                operationRef: 'neutral.write@1',
                completionRef: 'neutral.complete@1'
            },
            {
                key: 'test',
                kind: 'work',
                stageKey: 'work',
                laneKey: 'runner',
                executorSlot: 'runner',
                operationRef: 'neutral.test@1',
                completionRef: 'neutral.complete@1'
            },
            { key: 'done', kind: 'terminal', stageKey: 'work', outcome: 'completed' }
        ],
        edges: [
            { from: 'author', to: 'test' },
            { from: 'test', to: 'done' }
        ],
        roundPolicy: {
            entryNodeKey: 'author',
            onRework: 'await_new_subject_then_next_round',
            onLimit: 'attention',
            newVersionWhileActive: 'supersede_round',
            terminalOutcomes: ['completed']
        },
        failurePolicy: { requiredNodeFailure: 'block_and_attention', unknownExecution: 'inspect_without_replay' }
    })
    const binding = projectPipelineBindingSchema.parse({
        templateRef: 'neutral.template@1',
        parameters: {},
        roleBindings: {
            author: { kind: 'assistant', selectionKey: assistantId },
            reviewer: { kind: 'human', selectionKey: 'reviewers' },
            runner: { kind: 'service', selectionKey: 'test-service' }
        },
        executorBindings: {
            writer: { kind: 'assistant', roleKey: 'author', selectionKey: assistantId, appointmentId: randomUUID() },
            runner: { kind: 'service', roleKey: 'runner', selectionKey: 'test-service' }
        }
    })
    const input: ProjectPipelineResponsibilityContext = {
        instanceId: randomUUID(),
        roundId: randomUUID(),
        definition,
        binding,
        historical: false,
        closed: false,
        canManage: true,
        subjects: [{ resolverRef: 'neutral.subject@1', objectKey: 'document', version: '1', digest: 'a'.repeat(64) }]
    }
    return { context, input, assistantId }
}

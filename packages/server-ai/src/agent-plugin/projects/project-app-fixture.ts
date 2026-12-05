import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { AGENT_PROJECT_ADAPTERS as refs } from '@xpert-ai/contracts'

/** Minimal two-stage, file-only application used by import and runtime contract tests. */
export async function writeProjectAppFixture(root: string) {
    const put = async (path: string, data: string | object) => {
        await mkdir(dirname(join(root, path)), { recursive: true })
        await writeFile(join(root, path), typeof data === 'string' ? data : JSON.stringify(data))
    }
    const pipeline = {
        schemaVersion: 1,
        template: {
            key: 'example.production',
            version: '1.0.0',
            title: 'Example',
            executionAuthority: 'platform',
            projectTypes: [{ applicationKey: 'agent-plugin/example:production', projectTypeKey: 'production' }],
            subjectResolverRef: refs.subject,
            topology: { source: 'definition' },
            hostRequirements: { protocol: 1, features: { 'pipeline.core': 1, 'pipeline.managed': 1 } },
            roles: [{ key: 'assistant', allowedKinds: ['assistant'] }],
            lanes: [{ key: 'assistant', roleKey: 'assistant', label: 'Assistant', order: 0 }],
            stages: ['produce', 'review'].map((key, order) => ({ key, label: key, order })),
            nodes: [
                ...['produce', 'review'].map((key, index) => ({
                    key,
                    kind: 'work',
                    label: key,
                    stageKey: key,
                    laneKey: 'assistant',
                    executorSlot: 'assistant',
                    operationRef: index ? refs.operation : refs.initialOperation,
                    completionRef: refs.completion,
                    inputBindings: {
                        requirement: { from: 'subject' },
                        ...(index ? { previous: { from: 'node_output', nodeKey: 'produce', port: 'result' } } : {})
                    },
                    outputPorts: { result: refs.evidenceSchema }
                })),
                { key: 'accepted', kind: 'terminal', stageKey: 'review', outcome: 'accepted' }
            ],
            edges: [
                { from: 'produce', to: 'review' },
                { from: 'review', to: 'accepted' }
            ],
            roundPolicy: {
                entryNodeKey: 'produce',
                maxRounds: 3,
                onRework: 'await_new_subject_then_next_round',
                onLimit: 'attention',
                newVersionWhileActive: 'supersede_round',
                terminalOutcomes: ['accepted']
            },
            failurePolicy: { requiredNodeFailure: 'block_and_attention', unknownExecution: 'inspect_without_replay' }
        },
        binding: {
            templateRef: 'example.production@1.0.0',
            roleBindings: {},
            parameters: {},
            executorBindings: {
                assistant: { kind: 'assistant', roleKey: 'assistant', selectionKey: 'configure-assistant' }
            },
            limits: { maxConcurrentExecutions: 1, maxTechnicalAttemptsPerNode: 3 }
        }
    }
    const app = {
        schemaVersion: 1,
        key: 'production',
        title: 'Example',
        projectType: { key: 'production', title: 'Production', binding: { kind: 'project' } },
        assistantTemplateKey: 'assistant',
        pipeline: 'app/pipeline.json',
        form: 'app/form.json',
        document: 'app/document.json',
        skillKey: 'example',
        stages: {
            produce: { instructions: 'skills/example/produce.md', resultSchema: 'app/result.schema.json' },
            review: {
                instructions: 'skills/example/review.md',
                resultSchema: 'app/result.schema.json',
                verdictPath: '/verdict',
                successValue: 'pass'
            }
        },
        delivery: { title: 'Delivery', candidateStage: 'produce', reviewStage: 'review', primaryRole: 'video' }
    }
    await put('app/project.json', app)
    await put('app/pipeline.json', pipeline)
    await put('app/form.json', {
        templateRef: 'example.production@1.0.0',
        description: { en_US: 'Example' },
        assistantSlots: [{ slot: 'assistant', label: { en_US: 'Assistant' } }],
        parameters: []
    })
    await put('app/document.json', {
        schemaVersion: 1,
        title: 'Brief',
        directory: 'briefs',
        template: 'app/brief.md',
        metadataSchema: 'app/metadata.schema.json',
        materialsPath: '/materials'
    })
    await put('app/brief.md', '---\ntopic: Example\n---\n# Requirements\nMake the requested deliverable.')
    await put('app/metadata.schema.json', {
        type: 'object',
        properties: { topic: { type: 'string', minLength: 1 } },
        required: ['topic']
    })
    await put('app/result.schema.json', { type: 'object', properties: { verdict: { enum: ['pass', 'fail'] } } })
    await put('skills/example/produce.md', 'Produce the requested files.')
    await put('skills/example/review.md', 'Independently inspect the fixed candidate.')
    return { put, app, pipeline }
}

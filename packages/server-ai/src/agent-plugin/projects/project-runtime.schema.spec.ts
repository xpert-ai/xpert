import { randomUUID } from 'node:crypto'
import { AGENT_PROJECT_ADAPTERS, type ProjectPipelineJsonValue } from '@xpert-ai/contracts'
import type { ProjectPipelineAssistantContext } from '@xpert-ai/plugin-sdk'
import { parseProjectStageContext } from './project-runtime.schema'

function context(input: ProjectPipelineJsonValue): ProjectPipelineAssistantContext {
    return {
        actor: { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() },
        projectId: randomUUID(),
        work: {
            instanceId: randomUUID(),
            runId: randomUUID(),
            roundId: randomUUID(),
            nodeInstanceId: randomUUID(),
            operationId: randomUUID(),
            inputDigest: 'a'.repeat(64),
            generation: 1
        },
        idempotencyKey: randomUUID(),
        subjects: [
            {
                resolverRef: AGENT_PROJECT_ADAPTERS.subject,
                objectKey: 'b'.repeat(64),
                version: '1',
                digest: 'c'.repeat(64)
            }
        ],
        inputs: {},
        context: input,
        parameters: {},
        executor: {
            xpertId: randomUUID(),
            workspaceId: randomUUID(),
            publishedVersion: '1',
            executionId: randomUUID(),
            conversationId: randomUUID()
        }
    }
}

describe('Agent Project operation context', () => {
    const inputs: ProjectPipelineJsonValue[] = [
        { requirementsFile: 'brief.md', notes: 'Chinese narration', references: ['logo.svg', 'https://example.test'] },
        'Explain collaboration',
        ['brief.md', 'logo.svg'],
        0,
        false,
        null,
        {}
    ]
    it.each(inputs.map((input) => ({ input })))(
        'preserves generic business input across JSON storage: $input',
        ({ input }) => {
            const original = context(input)
            expect(parseProjectStageContext(JSON.parse(JSON.stringify(original)))).toEqual(original)
        }
    )
    it('keeps business fields separate from execution identity and host parameters', () => {
        const original = context({
            actor: { userId: 'untrusted' },
            projectId: 'other-project',
            parameters: { agentProjectApp: 'other-app' }
        })
        const parsed = parseProjectStageContext(original)
        expect(parsed.actor).toEqual(original.actor)
        expect(parsed.projectId).toBe(original.projectId)
        expect(parsed.parameters).toEqual({})
        expect(parsed.context).toEqual(original.context)
    })
    it('rejects missing context instead of silently losing the launch input', () => {
        const { context: omitted, ...missing } = context({ requirementsFile: 'brief.md' })
        expect(omitted).toEqual({ requirementsFile: 'brief.md' })
        expect(() => parseProjectStageContext(missing)).toThrow()
    })
    it('does not accept a requirement snapshot protocol on the stage envelope', () => {
        expect(() => parseProjectStageContext({ ...context({}), snapshotId: randomUUID() })).toThrow()
    })
})

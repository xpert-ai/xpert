import type { StructuredToolInterface } from '@langchain/core/tools'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Test } from '@nestjs/testing'
import { parseCapabilityTemplateDraft } from '../../xpert-template/capabilities/template-draft'
import { XpertWorkspaceAccessService } from '../../xpert-workspace/workspace-access.service'
import { AuthoringResources } from './authoring-resources.service'
import { AuthoringTools, advancedNames } from './authoring'
import { CreationMiddleware } from './creation.middleware'
import { CreationService } from './creation.service'
import { AssistantDslService } from './dsl.service'
import { creationNode, policy } from './policy'
import { targetRef } from './reference'
import { review } from './approval'

jest.mock('@xpert-ai/server-config', () => ({
    ...jest.requireActual('@xpert-ai/server-config'),
    environment: { ...jest.requireActual('@xpert-ai/server-config').environment, secretsEncryptionKey: 'unit-test' }
}))
jest.mock('./approval', () => ({ review: jest.fn() }))

it('ships one advanced creator and uses the same creation entry as simple mode', () => {
    const yaml = readFileSync(join(__dirname, '../../xpert-template/templates/xpert-authoring-assistant.yaml'), 'utf8')
    const draft = parseCapabilityTemplateDraft(yaml)
    expect(creationNode(draft)?.options).toEqual({ mode: 'advanced' })
    expect(yaml.match(/provider: assistant-creation/g)).toHaveLength(1)
    expect(yaml).toContain('create_assistant')
    expect(yaml).not.toMatch(/newXpert|XpertAuthoringMiddleware|targetXpertId|Studio/)
    expect(policy.parse(creationNode(draft).options).personalPublish).toBe(false)
})

/** Exercise the real LangChain schemas and signed target checks with no database or user session. */
async function fixture() {
    const origin = { userId: 'u', tenantId: 't', organizationId: 'o', thread: 'thread', creator: randomUUID() }
    const ctx = { origin, settings: policy.parse({ mode: 'advanced' }), message: 'm' }
    const row = { id: randomUUID(), workspaceId: 'authorized', draft: { name: 'target' } }
    const ref = targetRef(origin, row.id)
    const revision = 'c'.repeat(64)
    const creation = {
        asEditor: (_call: unknown, operation: (scope: typeof ctx) => Promise<unknown>) => operation(ctx),
        createdHere: jest.fn().mockResolvedValue(false),
        target: jest.fn().mockResolvedValue(row)
    }
    const dsl = {
        read: jest.fn(() => ({ revision, dslYaml: 'draft' })),
        edit: jest.fn().mockResolvedValue({ valid: true, applied: false })
    }
    const resources = {
        listSkills: jest.fn(),
        skillId: jest.fn(),
        deleteSkill: jest.fn(),
        createSkill: jest.fn(),
        editWorkflow: jest.fn()
    }
    const spaces = { assertCanManage: jest.fn() }
    const module = await Test.createTestingModule({
        providers: [
            AuthoringTools,
            CreationMiddleware,
            { provide: CreationService, useValue: creation },
            { provide: AssistantDslService, useValue: dsl },
            { provide: AuthoringResources, useValue: resources },
            { provide: XpertWorkspaceAccessService, useValue: spaces }
        ]
    }).compile()
    const tools: StructuredToolInterface[] = module.get(AuthoringTools).tools(() => ({
        host: { tenantId: origin.tenantId, userId: origin.userId },
        executionId: 'run',
        settings: ctx.settings
    }))
    const invoke = (name: string, input: Record<string, unknown>) =>
        tools
            .find((t) => t.name === name)
            .invoke(input, {
                configurable: { context: { targetXpertId: row.id, env: { targetXpertId: row.id } } }
            })
    return { module, tools, invoke, creation, dsl, spaces, resources, ref, revision, row }
}
beforeEach(() => jest.resetAllMocks())

it('requires a signed target and an explicit revision even after reading the same draft', async () => {
    const { module, tools, invoke, creation, dsl, ref, revision } = await fixture()
    try {
        const names = module.get(CreationMiddleware).getToolNames({ mode: 'advanced' })
        expect(tools.map((t) => t.name)).toEqual(advancedNames)
        expect(new Set(names).size).toBe(names.length)
        expect(names).not.toContain('newXpert')
        expect(names.filter((n) => n === 'create_assistant')).toHaveLength(1)
        await expect(invoke('getCurrentXpert', {})).rejects.toThrow()
        expect(creation.target).not.toHaveBeenCalled()
        await invoke('getCurrentXpert', { targetRef: ref })
        await expect(invoke('editXpert', { dslYaml: 'new', targetRef: ref, apply: true })).rejects.toThrow()
        await expect(invoke('editXpert', { dslYaml: 'new', revision, apply: true })).rejects.toThrow()
        expect(dsl.edit).not.toHaveBeenCalled()
        await invoke('editXpert', { targetRef: ref, revision, dslYaml: 'new' })
        expect(dsl.edit).toHaveBeenCalledWith(expect.anything(), { revision, dslYaml: 'new', apply: false })
    } finally {
        await module.close()
    }
})

it('uses only the resolved workspace and binds removal approval to the selected skill', async () => {
    const { module, invoke, spaces, resources, ref } = await fixture()
    try {
        const id = randomUUID()
        await invoke('getAvailableSkills', { targetRef: ref })
        expect(resources.listSkills).toHaveBeenCalledWith('authorized')
        resources.skillId.mockResolvedValue(id)
        jest.mocked(review).mockResolvedValueOnce({ outcome: 'rejected' })
        await invoke('deleteSkill', { targetRef: ref, skillName: 'Example' })
        expect(spaces.assertCanManage).toHaveBeenCalledWith('authorized')
        expect(review).toHaveBeenCalledWith(
            expect.anything(),
            'deleteSkill',
            expect.objectContaining({ skillId: id, workspace: 'authorized' }),
            undefined
        )
        expect(resources.deleteSkill).not.toHaveBeenCalled()
    } finally {
        await module.close()
    }
})

it('refuses a changed target between approval and a workspace mutation', async () => {
    const { module, invoke, creation, row, resources, ref } = await fixture()
    try {
        creation.target.mockResolvedValueOnce(row).mockResolvedValueOnce({ ...row, workspaceId: 'different' })
        await expect(
            invoke('newSkill', { targetRef: ref, userIntent: 'create', skillMarkdown: 'content' })
        ).rejects.toThrow()
        expect(resources.createSkill).not.toHaveBeenCalled()
    } finally {
        await module.close()
    }
})

it('requires approval to apply an explicit revision to an existing assistant', async () => {
    const { module, invoke, dsl, ref, revision } = await fixture()
    try {
        jest.mocked(review).mockResolvedValueOnce({ outcome: 'rejected' })
        await invoke('editXpert', { targetRef: ref, revision, apply: true, dslYaml: 'proposed' })
        expect(review).toHaveBeenCalledWith(
            expect.anything(),
            'editXpert',
            expect.objectContaining({ revision, dslYaml: 'proposed' }),
            undefined
        )
        expect(dsl.edit).not.toHaveBeenCalled()
    } finally {
        await module.close()
    }
})

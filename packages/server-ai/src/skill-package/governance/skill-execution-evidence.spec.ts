import { AIMessage, ToolMessage, type ToolMessageFieldsWithToolCallId } from '@langchain/core/messages'
import { hasManagedSkillRead } from './skill-execution-evidence'

const binding = { executionId: 'run-1', projectId: 'project-1', skillId: 'skill-1', versionId: 'version-1' }
const usage = {
    skillId: binding.skillId,
    name: 'Yield',
    version: binding.versionId,
    executionId: binding.executionId,
    source: { type: 'project', id: binding.projectId },
    activation: 'read',
    toolCallId: 'call-1',
    loadedAt: '2026-11-29T00:00:00.000Z'
}
const message = (patch: Partial<ToolMessageFieldsWithToolCallId> = {}) =>
    new ToolMessage({
        content: 'Skill instructions',
        name: 'read_skill_file',
        tool_call_id: 'call-1',
        artifact: { type: 'xpert_skill_usage', usage },
        ...patch
    }).toDict()

it('requires a successful native tool observation for the exact run, Project and version', () => {
    expect(hasManagedSkillRead([message()], binding)).toBe(true)
    for (const field of ['executionId', 'projectId', 'skillId', 'versionId'] as const)
        expect(hasManagedSkillRead([message()], { ...binding, [field]: 'other' })).toBe(false)
    expect(hasManagedSkillRead([message({ status: 'error' })], binding)).toBe(false)
    expect(hasManagedSkillRead([message({ name: 'other_tool' })], binding)).toBe(false)
    expect(hasManagedSkillRead([message({ tool_call_id: 'other-call' })], binding)).toBe(false)
})

it('does not accept a model claim or an absent usage artifact as proof of loading', () => {
    expect(hasManagedSkillRead([new AIMessage(JSON.stringify(usage)).toDict()], binding)).toBe(false)
    expect(hasManagedSkillRead([message({ artifact: undefined })], binding)).toBe(false)
    expect(hasManagedSkillRead(undefined, binding)).toBe(false)
})

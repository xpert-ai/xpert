import type { StoredMessage } from '@langchain/core/messages'
import { readSkillUsageArtifact } from '../plugins/skills-middleware/skill-usage'

/** Successful tool observations are separate from model claims and package availability. */
export function hasManagedSkillRead(
    messages: StoredMessage[] | undefined,
    binding: { executionId: string; projectId: string; skillId: string; versionId: string }
) {
    return (
        messages?.some((message) => {
            if (message.type !== 'tool' || message.data.name !== 'read_skill_file' || !('artifact' in message.data))
                return false
            if ('status' in message.data && message.data.status === 'error') return false
            const usage = readSkillUsageArtifact(message.data.artifact)
            return (
                !!usage &&
                usage.toolCallId === message.data.tool_call_id &&
                usage.executionId === binding.executionId &&
                usage.source.type === 'project' &&
                usage.source.id === binding.projectId &&
                usage.skillId === binding.skillId &&
                usage.version === binding.versionId
            )
        }) ?? false
    )
}

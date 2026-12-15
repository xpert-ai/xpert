import { builtinIcon } from '../../../shared/icons/builtin-icons'
import type { IconDefinition, ToolDisplayDeclaration } from '@xpert-ai/contracts'
import { toolInputTarget } from '../../../shared/tool-display'

// Keep the read action's glyph independent of the middleware's catalog icon.
const readSkillFileIcon: IconDefinition = {
    type: 'svg',
    color: 'currentColor',
    value: builtinIcon('skill')
}

export const readSkillFileDisplayMetadata = {
    toolDisplay: {
        tool: 'read_skill_file',
        activity: { kind: 'skill', action: 'read' },
        target: toolInputTarget('path', true),
        outputMode: 'summary',
        outputSummary: { en_US: 'Skill instructions read', zh_Hans: '已读取技能说明' }
    } satisfies ToolDisplayDeclaration,
    toolName: {
        en_US: 'Read skill file',
        zh_Hans: '读取技能文件'
    },
    toolIcon: readSkillFileIcon
}

import type { IconDefinition, ToolActivity } from '@xpert-ai/chatkit-types'
import type { ToolDisplayDeclaration } from '@xpert-ai/contracts'
import { z } from 'zod'
import { builtinIcon, type BuiltinIconName } from '../../shared/icons/builtin-icons'

export const parsedFileChangeSummary = z
    .string()
    .trim()
    .min(1)
    .max(160)
    .optional()
    .describe("Concise description of this operation in the user's language.")

const icon = (name: BuiltinIconName): IconDefinition => ({
    type: 'svg',
    value: builtinIcon(name)
})
const search = icon('search')
const file = icon('summary')
const table = icon('table')
const images = icon('image')
const list = icon('list')

function display(tool: string, en_US: string, zh_Hans: string, toolIcon: IconDefinition, activity: ToolActivity) {
    const title = { en_US, zh_Hans }
    return {
        toolName: title,
        toolIcon,
        toolDisplay: {
            tool,
            activity
        } satisfies ToolDisplayDeclaration
    }
}

export const parsedFileToolMetadata = {
    parsed_file_search: display('parsed_file_search', 'Search parsed files', '搜索已解析文件', search, {
        kind: 'file',
        action: 'search'
    }),
    parsed_file_search_all: display('parsed_file_search_all', 'Search all parsed files', '搜索全部已解析文件', search, {
        kind: 'file',
        action: 'search'
    }),
    parsed_file_read: display('parsed_file_read', 'Read parsed file content', '读取已解析文件内容', file, {
        kind: 'file',
        action: 'read'
    }),
    parsed_file_read_by_path: display(
        'parsed_file_read_by_path',
        'Read parsed file by path',
        '按路径读取已解析文件',
        file,
        { kind: 'file', action: 'read' }
    ),
    parsed_file_preview: display('parsed_file_preview', 'Preview parsed file', '查看文件解析概况', file, {
        kind: 'file',
        action: 'read'
    }),
    parsed_file_page_images: display('parsed_file_page_images', 'List parsed page images', '列出文件页面图像', images, {
        kind: 'file',
        action: 'list'
    }),
    parsed_file_table_query: display('parsed_file_table_query', 'Query parsed tables', '查询已解析表格', table, {
        kind: 'data',
        action: 'query'
    }),
    parsed_file_list: display('parsed_file_list', 'List parsed files', '列出已解析文件', list, {
        kind: 'file',
        action: 'list'
    })
}

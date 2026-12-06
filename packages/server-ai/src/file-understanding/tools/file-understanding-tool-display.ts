import type { IconDefinition, ToolActivity } from '@xpert-ai/chatkit-types'
import type { ToolDisplayDeclaration } from '@xpert-ai/contracts'
import { z } from 'zod'

export const parsedFileChangeSummary = z
    .string()
    .trim()
    .min(1)
    .max(160)
    .optional()
    .describe("Concise description of this operation in the user's language.")

const icon = (paths: string): IconDefinition => ({
    type: 'svg',
    value: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`
})
const search = icon('<circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/>')
const file = icon('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8ZM14 2v6h6M8 13h8M8 17h6"/>')
const table = icon('<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 9v12"/>')
const images = icon(
    '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8" cy="8" r="1"/><path d="m21 15-5-5L5 21"/>'
)
const list = icon('<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>')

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

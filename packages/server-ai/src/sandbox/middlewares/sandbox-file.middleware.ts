import { FileActivityStorage } from './file-activity-storage.service'
import { fileToolDisplay } from '../../shared/tool-display'
import { tool } from '@langchain/core/tools'
import { TAgentMiddlewareMeta, TAgentRunnableConfigurable } from '@xpert-ai/contracts'
import { Inject, Injectable } from '@nestjs/common'
import {
    AgentMiddleware,
    AgentMiddlewareStrategy,
    BaseSandbox,
    IAgentMiddlewareContext,
    IAgentMiddlewareStrategy,
    PromiseOrValue,
    workspaceToolFilePathSchema,
    workspaceToolDirectoryPathSchema,
    workspaceFileMutationMetadata,
    relativeWorkspaceToolPath
} from '@xpert-ai/plugin-sdk'
import { resolve } from 'node:path'
import { z } from 'zod/v3'
import { getToolCallId, withToolMessage } from './tool-message.utils'
import { observeFileChanges } from './file-activity'
import { createPresentFilesTool } from './present-files.tool'
import { FILE_PRESENTATION_DESCRIPTION } from './file-presentation-format'
import { assertSandboxFeatureEnabled } from './xpert-feature-gate'

const SANDBOX_FILE_MIDDLEWARE_NAME = 'SandboxFile'
const WORKSPACE_PATH_REQUIREMENT =
    'Use a workspace-relative path or an absolute path within the active sandbox working directory.'
const WORKSPACE_DIRECTORY_REQUIREMENT = `${WORKSPACE_PATH_REQUIREMENT} Use . for the workspace root. A trailing directory slash is allowed.`

const indentationSchema = z
    .object({
        anchor_line: z
            .number()
            .optional()
            .describe('Anchor line to center the indentation lookup on (defaults to offset)'),
        max_levels: z.number().optional().describe('How many parent indentation levels to include (0 = unlimited)'),
        include_siblings: z
            .boolean()
            .optional()
            .describe('When true, include additional blocks that share the anchor indentation'),
        include_header: z
            .boolean()
            .optional()
            .describe('Include doc comments or attributes directly above the selected block'),
        max_lines: z.number().optional().describe('Hard cap on the number of lines returned in indentation mode')
    })
    .optional()

const readToolSchema = z.object({
    file_path: workspaceToolFilePathSchema.describe(WORKSPACE_PATH_REQUIREMENT),
    offset: z.number().optional().describe('The 1-indexed line number to start reading from (defaults to 1)'),
    limit: z.number().optional().describe('Maximum number of lines to return (defaults to 2000)'),
    mode: z
        .enum(['slice', 'indentation'])
        .optional()
        .describe('Mode: "slice" for simple ranges (default), "indentation" to expand around anchor line'),
    indentation: indentationSchema.describe('Configuration for indentation mode')
})

const globToolSchema = z.object({
    pattern: z
        .string()
        .min(1, 'Pattern is required.')
        .describe('The glob pattern to match files against (e.g., "**/*.ts", "src/*.py")'),
    path: workspaceToolDirectoryPathSchema
        .optional()
        .describe(`${WORKSPACE_DIRECTORY_REQUIREMENT} Defaults to the workspace root if not specified.`)
})

const grepToolSchema = z.object({
    pattern: z.string().min(1, 'Pattern is required.').describe('The regex pattern to search for in file contents'),
    path: workspaceToolDirectoryPathSchema
        .optional()
        .describe(`${WORKSPACE_DIRECTORY_REQUIREMENT} Defaults to the workspace root if not specified.`),
    include: z.string().optional().describe('File pattern to include in the search (e.g. "*.js", "*.{ts,tsx}")')
})

const editToolSchema = z
    .object({
        file_path: workspaceToolFilePathSchema.describe(WORKSPACE_PATH_REQUIREMENT),
        old_string: z.string().describe('Exact text to replace (must match file content)'),
        new_string: z.string().describe('Replacement text'),
        replace_all: z.boolean().optional().describe('Replace all occurrences (default false)')
    })
    .strict()

const multiEditToolSchema = z
    .object({
        file_path: workspaceToolFilePathSchema.describe(WORKSPACE_PATH_REQUIREMENT),
        edits: z
            .array(
                z
                    .object({
                        oldString: z
                            .string()
                            .min(1, 'Old string is required.')
                            .describe('Exact text to replace (must match file content)'),
                        newString: z.string().describe('Replacement text'),
                        replaceAll: z.boolean().optional().describe('Replace all occurrences (default false)')
                    })
                    .strict()
            )
            .min(1, 'At least one edit is required.')
            .describe('Array of edit operations to perform sequentially on the file')
    })
    .strict()

const writeToolSchema = z
    .object({
        file_path: workspaceToolFilePathSchema.describe(WORKSPACE_PATH_REQUIREMENT),
        content: z
            .string()
            .describe(
                'Complete file content as a single string. Special characters (quotes, newlines, etc.) must be properly escaped in JSON.'
            )
    })
    .strict()

const appendToolSchema = z
    .object({
        file_path: workspaceToolFilePathSchema.describe(WORKSPACE_PATH_REQUIREMENT),
        content: z
            .string()
            .describe(
                'Content to append to the file. Special characters (quotes, newlines, etc.) must be properly escaped in JSON.'
            )
    })
    .strict()

const listDirToolSchema = z.object({
    dir_path: workspaceToolDirectoryPathSchema.describe(WORKSPACE_DIRECTORY_REQUIREMENT),
    offset: z.number().optional().describe('1-indexed entry number to start from (defaults to 1)'),
    limit: z.number().optional().describe('Maximum number of entries to return (defaults to 25)'),
    depth: z.number().optional().describe('Maximum depth to traverse (defaults to 2)')
})

function getBackend(config: any): BaseSandbox {
    const configurable = config?.configurable as TAgentRunnableConfigurable | undefined
    const backend = configurable?.sandbox?.backend as BaseSandbox | undefined
    if (!backend) {
        throw new Error('Sandbox backend is not available.')
    }
    return backend
}

function getWorkingDirectory(config: any): string {
    const backend = getBackend(config)
    const configurable = config?.configurable as TAgentRunnableConfigurable | undefined
    return backend.workingDirectory || configurable?.sandbox?.workingDirectory
}

function resolveSandboxPath(config: any, input: string, directory = false) {
    const root = getWorkingDirectory(config)
    const relativePath = relativeWorkspaceToolPath(input, root, directory)
    return { relativePath, absolutePath: resolve(root, relativePath) }
}

function stringifyPortableFileResult(result: unknown, filePath: string) {
    const portableResult =
        typeof result === 'object' && result !== null && !Array.isArray(result)
            ? {
                  ...result,
                  path: filePath,
                  ...('error' in result && result.error
                      ? {
                            recovery: {
                                read: { tool: 'sandbox_read_file', arguments: { file_path: filePath } },
                                instruction:
                                    'Read the current file before retrying. Use sandbox_edit_file for an existing file, with unique exact text from that read. A failed batch may have persisted earlier edits: apply only changes still missing; never replay the whole batch blindly.'
                            }
                        }
                      : {})
              }
            : result
    return JSON.stringify(portableResult, null, 2)
}

@Injectable()
@AgentMiddlewareStrategy(SANDBOX_FILE_MIDDLEWARE_NAME)
export class SandboxFileMiddleware implements IAgentMiddlewareStrategy {
    constructor(
        @Inject(FileActivityStorage) private readonly fileActivityStorage: Pick<FileActivityStorage, 'persist'>
    ) {}

    meta: TAgentMiddlewareMeta = {
        name: SANDBOX_FILE_MIDDLEWARE_NAME,
        icon: {
            type: 'svg',
            value: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M14,2H6A2,2 0 0,0 4,4V20A2,2 0 0,0 6,22H18A2,2 0 0,0 20,20V8L14,2M18,20H6V4H13V9H18V20Z"/></svg>`
        },
        label: {
            en_US: 'Sandbox File Tools',
            zh_Hans: '沙箱文件工具'
        },
        description: {
            en_US: 'Adds file operation tools (read, glob, grep, write, edit, multi-edit, list-dir) via the sandbox backend.',
            zh_Hans: '添加通过沙箱后端进行文件操作的工具（读取、glob、grep、写入、编辑、多编辑、列出目录）。'
        },
        features: ['sandbox'],
        configSchema: {
            type: 'object',
            properties: {}
        }
    }

    createMiddleware(_options: unknown, context: IAgentMiddlewareContext): PromiseOrValue<AgentMiddleware> {
        assertSandboxFeatureEnabled(context, SANDBOX_FILE_MIDDLEWARE_NAME)

        const readTool = tool(
            async ({ file_path: inputPath, offset, limit, mode, indentation }, config) => {
                const backend = getBackend(config)
                const { absolutePath: resolvedFilePath, relativePath: file_path } = resolveSandboxPath(
                    config,
                    inputPath
                )
                return withToolMessage(
                    getToolCallId(config),
                    'sandbox_read_file',
                    file_path,
                    { file_path, offset, limit },
                    () => backend.read(resolvedFilePath, offset, limit, mode, indentation)
                )
            },
            {
                name: 'sandbox_read_file',
                metadata: {
                    toolDisplay: fileToolDisplay('sandbox_read_file', 'read', 'file_path'),
                    toolName: { en_US: 'Read file', zh_Hans: '读取文件' }
                },
                description:
                    'Reads a file in the sandbox with 1-indexed line numbers, supporting slice and indentation-aware block modes.',
                schema: readToolSchema,
                verboseParsingErrors: true
            }
        )

        const globTool = tool(
            async ({ pattern, path }, config) => {
                const backend = getBackend(config)
                const { absolutePath: resolvedPath } = resolveSandboxPath(config, path ?? '.', true)
                return withToolMessage(getToolCallId(config), 'sandbox_glob', pattern, { pattern, path }, () =>
                    backend.glob(pattern, resolvedPath)
                )
            },
            {
                name: 'sandbox_glob',
                metadata: {
                    toolDisplay: fileToolDisplay('sandbox_glob', 'search', 'pattern', false),
                    toolName: { en_US: 'Find files', zh_Hans: '查找文件' }
                },
                description:
                    'Fast file pattern matching tool. Returns workspace-relative file paths that can be passed directly to sandbox_read_file. Use this when you need to find files by name patterns.',
                schema: globToolSchema,
                verboseParsingErrors: true
            }
        )

        const grepTool = tool(
            async ({ pattern, path, include }, config) => {
                const backend = getBackend(config)
                const { absolutePath: resolvedPath } = resolveSandboxPath(config, path ?? '.', true)
                return withToolMessage(getToolCallId(config), 'sandbox_grep', pattern, { pattern, path, include }, () =>
                    backend.grep(pattern, resolvedPath, include)
                )
            },
            {
                name: 'sandbox_grep',
                metadata: {
                    toolDisplay: fileToolDisplay('sandbox_grep', 'search', 'pattern', false),
                    toolName: { en_US: 'Search file contents', zh_Hans: '搜索文件内容' }
                },
                description:
                    'Fast content search tool using regex. Returns workspace-relative file paths and line numbers. Pass the file path to sandbox_read_file; use include to filter files by pattern.',
                schema: grepToolSchema,
                verboseParsingErrors: true
            }
        )

        const editTool = tool(
            async ({ file_path: inputPath, old_string, new_string, replace_all }, config) => {
                const toolCallId = getToolCallId(config)
                const backend = getBackend(config)
                const { absolutePath: resolvedFilePath, relativePath: file_path } = resolveSandboxPath(
                    config,
                    inputPath
                )
                return withToolMessage(toolCallId, 'sandbox_edit_file', file_path, { file_path }, async () => {
                    const result = await observeFileChanges(
                        this.fileActivityStorage,
                        context,
                        backend,
                        toolCallId,
                        'sandbox_edit_file',
                        () => backend.edit(resolvedFilePath, old_string, new_string, replace_all),
                        file_path
                    )
                    return stringifyPortableFileResult(result, file_path)
                })
            },
            {
                name: 'sandbox_edit_file',
                description:
                    'Edit a file by replacing exact text. Returns oldLines/newLines for argument sizes, changed, and diff.removed/diff.added for actual file line changes. Large arguments with a small diff indicate a broad replacement. Identical replacements succeed with changed=false and a zero diff. If diffUnavailable is present, statistics could not be measured; it does not mean zero changes. Missing or ambiguous matches return errors.',
                schema: editToolSchema,
                verboseParsingErrors: true,
                metadata: {
                    ...workspaceFileMutationMetadata,
                    toolDisplay: fileToolDisplay('sandbox_edit_file', 'write', 'file_path'),
                    toolName: { en_US: 'Edit file', zh_Hans: '编辑文件' }
                }
            }
        )

        const writeTool = tool(
            async ({ file_path: inputPath, content }, config) => {
                const toolCallId = getToolCallId(config)
                const backend = getBackend(config)
                const { absolutePath: resolvedFilePath, relativePath: file_path } = resolveSandboxPath(
                    config,
                    inputPath
                )
                return withToolMessage(toolCallId, 'sandbox_write_file', file_path, { file_path }, async () => {
                    const result = await observeFileChanges(
                        this.fileActivityStorage,
                        context,
                        backend,
                        toolCallId,
                        'sandbox_write_file',
                        () => backend.write(resolvedFilePath, content),
                        file_path
                    )
                    return stringifyPortableFileResult(result, file_path)
                })
            },
            {
                name: 'sandbox_write_file',
                description: `Create a new file with the provided content. Fails if the file already exists. Never use this to overwrite an opened editing copy: read it, then use sandbox_edit_file or sandbox_multi_edit_file.

Write complete, continuous content in one call when possible; only if it is expected to exceed the output token limit, end at a natural paragraph or section boundary and use sandbox_append_file to continue.

CRITICAL FORMAT REQUIREMENTS:
1. Parameters must be a SINGLE object with two fields: file_path and content
2. The content field must be a SINGLE string containing the entire file content
3. Do NOT split the content into multiple objects or array elements
4. All special characters (quotes, newlines, etc.) must be properly JSON-escaped

CORRECT format:
{
  "file_path": "path/to/file.js",
  "content": "const x = 1;\\nconst y = 2;\\nconsole.log(x + y);"
}

INCORRECT format (DO NOT USE):
[
  {"file_path": "/path/to/file.js", "content": "const x = 1;"},
  {"content": "const y = 2;"}
]`,
                schema: writeToolSchema,
                verboseParsingErrors: true,
                metadata: {
                    ...workspaceFileMutationMetadata,
                    toolDisplay: fileToolDisplay('sandbox_write_file', 'write', 'file_path'),
                    toolName: { en_US: 'Create file', zh_Hans: '创建文件' }
                }
            }
        )

        const appendTool = tool(
            async ({ file_path: inputPath, content }, config) => {
                const toolCallId = getToolCallId(config)
                const backend = getBackend(config)
                const { absolutePath: resolvedFilePath, relativePath: file_path } = resolveSandboxPath(
                    config,
                    inputPath
                )
                return withToolMessage(toolCallId, 'sandbox_append_file', file_path, { file_path }, async () => {
                    const result = await observeFileChanges(
                        this.fileActivityStorage,
                        context,
                        backend,
                        toolCallId,
                        'sandbox_append_file',
                        () => backend.append(resolvedFilePath, content),
                        file_path
                    )
                    return stringifyPortableFileResult(result, file_path)
                })
            },
            {
                name: 'sandbox_append_file',
                description: `Append content to an existing file, or create it if it doesn't exist.

Write complete, continuous content in one call when possible; only if it is expected to exceed the output token limit, end at a natural paragraph or section boundary and use sandbox_append_file to continue.

CRITICAL FORMAT REQUIREMENTS:
1. Parameters must be a SINGLE object with two fields: file_path and content
2. The content field must be a SINGLE string
3. All special characters (quotes, newlines, etc.) must be properly JSON-escaped`,
                schema: appendToolSchema,
                verboseParsingErrors: true,
                metadata: {
                    ...workspaceFileMutationMetadata,
                    toolDisplay: fileToolDisplay('sandbox_append_file', 'write', 'file_path'),
                    toolName: { en_US: 'Append to file', zh_Hans: '追加文件内容' }
                }
            }
        )

        const multiEditTool = tool(
            async ({ file_path: inputPath, edits }, config) => {
                const toolCallId = getToolCallId(config)
                const backend = getBackend(config)
                const { absolutePath: resolvedFilePath, relativePath: file_path } = resolveSandboxPath(
                    config,
                    inputPath
                )
                return withToolMessage(toolCallId, 'sandbox_multi_edit_file', file_path, { file_path }, async () => {
                    const result = await observeFileChanges(
                        this.fileActivityStorage,
                        context,
                        backend,
                        toolCallId,
                        'sandbox_multi_edit_file',
                        () =>
                            backend.multiEdit(
                                resolvedFilePath,
                                edits.map((edit) => {
                                    if (typeof edit.oldString !== 'string' || typeof edit.newString !== 'string') {
                                        throw new Error('Each edit requires oldString and newString')
                                    }
                                    return {
                                        oldString: edit.oldString,
                                        newString: edit.newString,
                                        replaceAll: edit.replaceAll
                                    }
                                })
                            ),
                        file_path
                    )
                    return stringifyPortableFileResult(result, file_path)
                })
            },
            {
                name: 'sandbox_multi_edit_file',
                description:
                    'Perform multiple sequential edits on a single file in one operation. Each result reports oldLines/newLines, changed, and diff.removed/diff.added for that step, not the net diff of the batch. All edits are applied sequentially, with each edit operating on the result of the previous edit. On a confirmed mismatch, failedEdit identifies the stopping point. If a batch receipt is lost, appliedEdits counts only confirmed edits and unconfirmedEdits gives the inclusive range to check. Read the current file after failure and apply only changes still missing. Use unique exact text from a fresh read, and prefer a small focused batch.',
                schema: multiEditToolSchema,
                verboseParsingErrors: true,
                metadata: {
                    ...workspaceFileMutationMetadata,
                    toolDisplay: fileToolDisplay('sandbox_multi_edit_file', 'write', 'file_path'),
                    toolName: { en_US: 'Apply file edits', zh_Hans: '批量编辑文件' }
                }
            }
        )

        const listDirTool = tool(
            async ({ dir_path, offset, limit, depth }, config) => {
                const backend = getBackend(config)
                const { absolutePath: resolvedDirPath } = resolveSandboxPath(config, dir_path, true)
                return withToolMessage(
                    getToolCallId(config),
                    'sandbox_list_dir',
                    dir_path,
                    { dir_path, offset, limit, depth },
                    () => backend.listDir(resolvedDirPath, offset, limit, depth)
                )
            },
            {
                name: 'sandbox_list_dir',
                metadata: {
                    toolDisplay: fileToolDisplay('sandbox_list_dir', 'list', 'dir_path'),
                    toolName: { en_US: 'List directory', zh_Hans: '列出目录' }
                },
                description:
                    'List directory contents recursively with depth control and pagination. All returned paths are relative to the workspace root, including entries under nested directories, and file paths can be passed directly to sandbox_read_file. Directories end with /, symlinks with @. Use dir_path="." for the workspace root; use offset and limit for pagination.',
                schema: listDirToolSchema,
                verboseParsingErrors: true
            }
        )

        for (const outputTool of [writeTool, appendTool, editTool, multiEditTool]) {
            outputTool.description += `\n\n${FILE_PRESENTATION_DESCRIPTION}`
        }
        return {
            name: SANDBOX_FILE_MIDDLEWARE_NAME,
            tools: [
                readTool,
                globTool,
                grepTool,
                writeTool,
                appendTool,
                editTool,
                multiEditTool,
                listDirTool,
                createPresentFilesTool(this.fileActivityStorage, context)
            ]
        }
    }
}

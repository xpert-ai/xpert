jest.mock('./file-activity-storage.service', () => ({ FileActivityStorage: class {} }))
import { WorkflowNodeTypeEnum } from '@xpert-ai/contracts'
import { SandboxFileMiddleware } from './sandbox-file.middleware'

jest.mock('@langchain/core/callbacks/dispatch', () => ({
    dispatchCustomEvent: jest.fn().mockResolvedValue(undefined)
}))

jest.mock('@xpert-ai/contracts', () => ({
    ChatMessageEventTypeEnum: {
        ON_TOOL_MESSAGE: 'ON_TOOL_MESSAGE'
    },
    ChatMessageStepCategory: {
        Program: 'Program'
    },
    WorkflowNodeTypeEnum: {
        MIDDLEWARE: 'middleware'
    },
    getToolCallIdFromConfig: (config: { metadata?: { tool_call_id?: string } }) => config?.metadata?.tool_call_id
}))

jest.mock('@xpert-ai/plugin-sdk', () => {
    class BaseSandbox {
        workingDirectory = ''
    }

    return {
        __esModule: true,
        BaseSandbox,
        AgentMiddlewareStrategy: () => (target: unknown) => target,
        ...jest.requireActual('../../../../plugin-sdk/src/lib/runtime/workspace-file-tools')
    }
})

describe('SandboxFileMiddleware', () => {
    const createXpertFeatures = () => ({
        opener: {
            enabled: false,
            message: '',
            questions: []
        },
        suggestion: {
            enabled: false,
            prompt: ''
        },
        textToSpeech: {
            enabled: false
        },
        speechToText: {
            enabled: false
        },
        sandbox: {
            enabled: true
        }
    })

    it('requires the sandbox xpert feature before creating middleware', async () => {
        const middleware = new SandboxFileMiddleware({ persist: jest.fn() })

        expect(() =>
            middleware.createMiddleware(
                {},
                {
                    tenantId: 'tenant-1',
                    userId: 'user-1',
                    xpertFeatures: null,
                    node: {
                        id: 'middleware-1',
                        key: 'middleware-1',
                        type: WorkflowNodeTypeEnum.MIDDLEWARE,
                        provider: 'sandbox-file'
                    },
                    runtime: {} as never,
                    tools: new Map()
                }
            )
        ).toThrow('SandboxFile requires the xpert sandbox feature to be enabled.')
    })

    it('creates middleware tools when the sandbox xpert feature is enabled', async () => {
        const middleware = new SandboxFileMiddleware({ persist: jest.fn() })

        const agentMiddleware = await Promise.resolve(
            middleware.createMiddleware(
                {},
                {
                    tenantId: 'tenant-1',
                    userId: 'user-1',
                    xpertFeatures: createXpertFeatures(),
                    node: {
                        id: 'middleware-1',
                        key: 'middleware-1',
                        type: WorkflowNodeTypeEnum.MIDDLEWARE,
                        provider: 'sandbox-file'
                    },
                    runtime: {} as never,
                    tools: new Map()
                }
            )
        )

        expect(agentMiddleware.tools.map((tool) => tool.name)).toEqual([
            'sandbox_read_file',
            'sandbox_glob',
            'sandbox_grep',
            'sandbox_write_file',
            'sandbox_append_file',
            'sandbox_edit_file',
            'sandbox_multi_edit_file',
            'sandbox_list_dir',
            'present_files'
        ])
        const fields = {
            sandbox_write_file: ['content', 'file_path'],
            sandbox_append_file: ['content', 'file_path'],
            sandbox_edit_file: ['file_path', 'new_string', 'old_string', 'replace_all'],
            sandbox_multi_edit_file: ['edits', 'file_path'],
            present_files: ['paths']
        }
        for (const [name, expected] of Object.entries(fields)) {
            const schema = agentMiddleware.tools.find((tool) => tool.name === name)?.schema
            if (!schema || !('shape' in schema)) throw new Error('Expected object schema')
            expect(Object.keys(schema.shape).sort()).toEqual(expected)
        }
    })

    const createFileTools = () =>
        new SandboxFileMiddleware({ persist: jest.fn() }).createMiddleware(
            {},
            {
                tenantId: 'tenant-1',
                userId: 'user-1',
                xpertFeatures: createXpertFeatures(),
                node: { id: 'files', key: 'files', type: WorkflowNodeTypeEnum.MIDDLEWARE, provider: 'SandboxFile' },
                runtime: {} as never,
                tools: new Map()
            }
        )

    it.each([
        { name: 'sandbox_read_file', valid: {}, invalid: [] },
        {
            name: 'sandbox_write_file',
            valid: { content: 'page' },
            invalid: [{ html: 'page' }, { content: ['page'] }, {}]
        },
        {
            name: 'sandbox_append_file',
            valid: { content: 'page' },
            invalid: [{ html: 'page' }, { content: ['page'] }, {}]
        },
        {
            name: 'sandbox_edit_file',
            valid: { old_string: 'old', new_string: 'new' },
            invalid: [{ old_string: 'old', new_string: 'new', replaceAll: true }]
        },
        {
            name: 'sandbox_multi_edit_file',
            valid: { edits: [{ oldString: 'old', newString: 'new' }] },
            invalid: [{ edits: [] }, { edits: [{ oldString: 'old', newString: 'new', replace_all: true }] }]
        }
    ])('rejects invalid $name arguments before invoking the backend', async ({ name, valid, invalid }) => {
        const created = await createFileTools()
        const fileTool = created.tools.find((tool) => tool.name === name)
        const backend = {
            workingDirectory: '/workspace',
            read: jest.fn(),
            write: jest.fn(),
            append: jest.fn(),
            edit: jest.fn(),
            multiEdit: jest.fn()
        }
        const config = { configurable: { sandbox: { backend } } }
        for (const file_path of ['  .html', '../page.html', '/workspace/../page.html']) {
            await expect(fileTool.invoke({ ...valid, file_path }, config)).rejects.toThrow('file_path')
        }
        for (const file_path of ['/workspace-sibling/page.html', '/workspace', '/other/page.html']) {
            await expect(fileTool.invoke({ ...valid, file_path }, config)).rejects.toThrow('working directory')
        }
        for (const args of invalid) {
            await expect(fileTool.invoke({ file_path: 'page.html', ...args }, config)).rejects.toThrow()
        }
        for (const operation of [backend.read, backend.write, backend.append, backend.edit, backend.multiEdit]) {
            expect(operation).not.toHaveBeenCalled()
        }
    })

    it('declares mutation intent only on tools that change file content', async () => {
        const created = await createFileTools()
        expect(created.tools.filter((tool) => tool.metadata?.workspaceFileOperation).map((tool) => tool.name)).toEqual([
            'sandbox_write_file',
            'sandbox_append_file',
            'sandbox_edit_file',
            'sandbox_multi_edit_file'
        ])
        for (const tool of created.tools.filter((tool) => tool.metadata?.workspaceFileOperation)) {
            expect(tool.metadata.workspaceFileOperation).toEqual({ type: 'mutation', pathArgument: 'file_path' })
        }
    })

    it.each([
        { name: 'sandbox_list_dir', argument: 'dir_path', valid: {} },
        { name: 'sandbox_glob', argument: 'path', valid: { pattern: '*.md' } },
        { name: 'sandbox_grep', argument: 'path', valid: { pattern: 'recipe' } }
    ])('validates $name discovery paths before backend access', async ({ name, argument, valid }) => {
        const created = await createFileTools()
        const operation = created.tools.find((tool) => tool.name === name)
        const backend = { workingDirectory: '/workspace', listDir: jest.fn(), glob: jest.fn(), grep: jest.fn() }
        const config = { configurable: { sandbox: { backend } } }
        for (const path of ['/workspace-sibling/.xpert/skills', '../other', 'data/../other', 'data//nested', ' data']) {
            await expect(operation.invoke({ ...valid, [argument]: path }, config)).rejects.toThrow()
        }
        for (const method of [backend.listDir, backend.glob, backend.grep]) expect(method).not.toHaveBeenCalled()
    })

    it('resolves only the directory argument and preserves reusable relative listing output', async () => {
        const created = await createFileTools()
        const list = created.tools.find((tool) => tool.name === 'sandbox_list_dir')
        const read = created.tools.find((tool) => tool.name === 'sandbox_read_file')
        const file = '.xpert/skills/production-quality/README.md'
        const output = `Workspace-relative directory: .xpert/skills/production-quality\n${file}\n`
        const backend = {
            workingDirectory: '/workspace/project',
            listDir: jest.fn().mockResolvedValue(output),
            read: jest.fn().mockResolvedValue('L1: Production quality')
        }
        const config = { configurable: { sandbox: { backend } } }
        expect(
            await list.invoke(
                { dir_path: '/workspace/project/.xpert/skills/production-quality/', offset: 2, limit: 3, depth: 1 },
                config
            )
        ).toBe(output)
        expect(backend.listDir).toHaveBeenLastCalledWith('/workspace/project/.xpert/skills/production-quality', 2, 3, 1)
        const listedFile = output.split('\n')[1]
        expect(await read.invoke({ file_path: listedFile }, config)).toBe('L1: Production quality')
        expect(backend.read).toHaveBeenCalledWith(
            `/workspace/project/${file}`,
            undefined,
            undefined,
            undefined,
            undefined
        )
        await list.invoke({ dir_path: '/workspace/project/' }, config)
        expect(backend.listDir).toHaveBeenLastCalledWith('/workspace/project', undefined, undefined, undefined)
    })

    it('uses the workspace root for omitted search paths', async () => {
        const created = await createFileTools()
        const backend = { workingDirectory: '/workspace/project', glob: jest.fn(), grep: jest.fn() }
        const config = { configurable: { sandbox: { backend } } }
        await created.tools.find((tool) => tool.name === 'sandbox_glob').invoke({ pattern: '*.md' }, config)
        await created.tools
            .find((tool) => tool.name === 'sandbox_grep')
            .invoke({ pattern: 'recipe', path: './' }, config)
        expect(backend.glob).toHaveBeenCalledWith('*.md', '/workspace/project')
        expect(backend.grep).toHaveBeenCalledWith('recipe', '/workspace/project', undefined)
    })

    it('resolves absolute search directories using the backend acquired for each call', async () => {
        const created = await createFileTools()
        const glob = created.tools.find((tool) => tool.name === 'sandbox_glob')
        const grep = created.tools.find((tool) => tool.name === 'sandbox_grep')
        for (const workingDirectory of ['/mnt/data', '/Users/example/My Projects/酒店']) {
            const backend = { workingDirectory, glob: jest.fn(), grep: jest.fn() }
            const config = { configurable: { sandbox: { backend } } }
            const path = workingDirectory + '/reports'
            await glob.invoke({ path, pattern: '*.json' }, config)
            await grep.invoke({ path, pattern: 'sales' }, config)
            expect(backend.glob).toHaveBeenCalledWith('*.json', path)
            expect(backend.grep).toHaveBeenCalledWith('sales', path, undefined)
        }
    })

    it('returns edit size and actual diff without rejecting unchanged replacements', async () => {
        const created = await createFileTools()
        const operation = created.tools.find((tool) => tool.name === 'sandbox_edit_file')
        const backend = {
            workingDirectory: '/workspace',
            edit: jest.fn().mockResolvedValue({
                path: '/workspace/body.md',
                occurrences: 1,
                oldLines: 1,
                newLines: 1,
                changed: false,
                diff: { removed: 0, added: 0 }
            })
        }
        const output = await operation.invoke(
            { file_path: '/workspace/body.md', old_string: '“三检制”', new_string: '“三检制”' },
            { configurable: { sandbox: { backend } } }
        )
        expect(backend.edit).toHaveBeenCalledWith('/workspace/body.md', '“三检制”', '“三检制”', undefined)
        expect(JSON.parse(output)).toEqual({
            path: 'body.md',
            occurrences: 1,
            oldLines: 1,
            newLines: 1,
            changed: false,
            diff: { removed: 0, added: 0 }
        })
    })

    it('preserves each batch edit statistic, including unchanged steps', async () => {
        const created = await createFileTools()
        const operation = created.tools.find((tool) => tool.name === 'sandbox_multi_edit_file')
        const results = [
            { oldLines: 500, newLines: 500, changed: true, diff: { removed: 1, added: 1 } },
            { oldLines: 1, newLines: 1, changed: false, diff: { removed: 0, added: 0 } }
        ]
        const backend = {
            workingDirectory: '/workspace',
            multiEdit: jest.fn().mockResolvedValue({
                path: '/workspace/body.md',
                results,
                progress: { mode: 'sequential', appliedEdits: 2 }
            })
        }
        const output = await operation.invoke(
            {
                file_path: '/workspace/body.md',
                edits: [
                    { oldString: 'old', newString: 'new' },
                    { oldString: 'same', newString: 'same' }
                ]
            },
            { configurable: { sandbox: { backend } } }
        )
        expect(backend.multiEdit).toHaveBeenCalledTimes(1)
        expect(JSON.parse(output)).toEqual({
            path: 'body.md',
            results,
            progress: { mode: 'sequential', appliedEdits: 2 }
        })
    })

    it('returns the caller workspace path instead of the provider absolute path after writing', async () => {
        const middleware = new SandboxFileMiddleware({ persist: jest.fn() })
        const agentMiddleware = await Promise.resolve(
            middleware.createMiddleware(
                {},
                {
                    tenantId: 'tenant-1',
                    userId: 'user-1',
                    xpertFeatures: createXpertFeatures(),
                    node: {
                        id: 'middleware-1',
                        key: 'middleware-1',
                        type: WorkflowNodeTypeEnum.MIDDLEWARE,
                        provider: 'sandbox-file'
                    },
                    runtime: {} as never,
                    tools: new Map()
                }
            )
        )
        const writeTool = agentMiddleware.tools.find((tool) => tool.name === 'sandbox_write_file')
        const backend = {
            workingDirectory: '/workspace',
            write: jest.fn().mockResolvedValue({
                path: '/workspace/reports/report.md',
                filesUpdate: null
            })
        }

        const result = await writeTool?.invoke(
            { file_path: 'reports/report.md', content: '# Report' },
            {
                configurable: { sandbox: { backend } },
                metadata: { tool_call_id: 'tool-call-1' }
            }
        )

        expect(backend.write).toHaveBeenCalledWith('/workspace/reports/report.md', '# Report')
        expect(JSON.parse(result as string)).toEqual({
            path: 'reports/report.md',
            filesUpdate: null
        })
    })
    it('exposes unconfirmed edits and the read action without another backend call', async () => {
        const created = await createFileTools()
        const operation = created.tools.find((tool) => tool.name === 'sandbox_multi_edit_file')
        const progress = { mode: 'sequential', appliedEdits: 1, unconfirmedEdits: { from: 2, to: 2 } }
        const results = [{ path: '/workspace/page.html', occurrences: 1, changed: true }]
        const backend = {
            workingDirectory: '/workspace',
            multiEdit: jest.fn().mockResolvedValue({
                path: '/workspace/page.html',
                error: 'truncated execution receipt',
                progress,
                results
            })
        }
        const output = await operation.invoke(
            {
                file_path: 'page.html',
                edits: [
                    { oldString: 'a', newString: 'b' },
                    { oldString: 'b', newString: 'c' }
                ]
            },
            { configurable: { sandbox: { backend } } }
        )
        expect(JSON.parse(output)).toMatchObject({
            path: 'page.html',
            error: 'truncated execution receipt',
            progress,
            results,
            recovery: { read: { tool: 'sandbox_read_file', arguments: { file_path: 'page.html' } } }
        })
        expect(backend.multiEdit).toHaveBeenCalledTimes(1)
    })

    it('keeps partial progress and returns a portable read step after a failed batch', async () => {
        const created = await createFileTools()
        const operation = created.tools.find((tool) => tool.name === 'sandbox_multi_edit_file')
        const backend = {
            workingDirectory: '/workspace',
            multiEdit: jest.fn().mockResolvedValue({
                error: 'second edit not found',
                path: '/workspace/page.html',
                progress: { mode: 'sequential', appliedEdits: 1, failedEdit: 2 }
            })
        }
        const output = await operation?.invoke(
            {
                file_path: 'page.html',
                edits: [
                    { oldString: 'old', newString: 'new' },
                    { oldString: 'missing', newString: 'new' }
                ]
            },
            { configurable: { sandbox: { backend } }, metadata: { tool_call_id: 'failed-batch' } }
        )
        if (typeof output !== 'string') throw new Error('Expected JSON result')
        const result = JSON.parse(output)
        expect(result.error).toBe('second edit not found')
        expect(result.progress).toEqual({ mode: 'sequential', appliedEdits: 1, failedEdit: 2 })
        expect(result.recovery.read).toEqual({ tool: 'sandbox_read_file', arguments: { file_path: 'page.html' } })
        expect(result.recovery.instruction).toContain('only changes still missing')
        expect(backend.multiEdit).toHaveBeenCalledTimes(1)
    })
})

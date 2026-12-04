jest.mock('../../skill-package.entity', () => ({
    SkillPackage: class SkillPackage {}
}))

jest.mock('../../skill-package.service', () => ({
    SkillPackageService: class SkillPackageService {}
}))

jest.mock('../../../skill-repository/repository-index/skill-repository-index.service', () => ({
    SkillRepositoryIndexService: class SkillRepositoryIndexService {}
}))

jest.mock('../../../xpert-workspace', () => ({
    getWorkspaceRoot: jest.fn(() => '/workspace-root')
}))

jest.mock('../../../xpert-workspace/workspace.entity', () => ({
    XpertWorkspace: class XpertWorkspace {}
}))

jest.mock('../../../sandbox', () => ({
    SandboxAcquireBackendCommand: class SandboxAcquireBackendCommand {
        constructor(public readonly payload: unknown) {}
    },
    SandboxCopyTreeCommand: class SandboxCopyTreeCommand {
        constructor(
            public readonly sandbox: unknown,
            public readonly copyTree: unknown
        ) {}
    }
}))

import { AIMessage, SystemMessage, isToolMessage } from '@langchain/core/messages'
import { createRuntimeSkillCapabilityId } from '@xpert-ai/contracts'
import { ResolveManagedProjectSkillsCommand } from '../../../xpert-project/commands/resolve-managed-project-skills.command'
import { SandboxCopyTreeCommand } from '../../../sandbox'
import { readSkillUsageArtifact } from './skill-usage'
import { SkillsMiddleware } from './index'
import { externalAssistantState } from '../../../shared/agent/external-assistant-state'
import { NsjailRunnerRequestError } from '../../../sandbox/nsjail/nsjail-runner.client'

describe('SkillsMiddleware Project Content', () => {
    it.each([false, true])(
        'reads managed current files without extra tool steps and refuses a changed version=%s',
        async (changesDuringRead) => {
            const middleware = new SkillsMiddleware(
                { find: jest.fn().mockResolvedValue([]) } as never,
                {} as never,
                {} as never,
                {} as never
            )
            let currentVersion = 'release-1'
            const execute = jest.fn(async (command) => {
                if (command instanceof ResolveManagedProjectSkillsCommand) {
                    expect(command.executionId).toBe('execution-1')
                    expect(command.skillIds).toEqual(['managed'])
                    return [{ id: 'managed', managedVersion: { versionId: currentVersion } }]
                }
                return undefined
            })
            Reflect.set(middleware, 'commandBus', { execute })
            Reflect.set(
                middleware,
                'loadProjectSkillMetadata',
                jest.fn().mockResolvedValue([
                    {
                        id: 'managed',
                        name: 'Current skill',
                        version: 'release-1',
                        source: 'project',
                        runtimeSource: 'project',
                        workspaceId: 'project:project-1',
                        path: '/runtime/skills/managed/SKILL.md',
                        projectPath: 'skills/managed',
                        packagePath: 'managed',
                        localPath: '/project/skills/managed'
                    }
                ])
            )
            const backend = {
                id: 'sandbox-1',
                execute: jest.fn(async () => {
                    if (changesDuringRead) currentVersion = 'release-2'
                    return { exitCode: 0, output: 'current instructions' }
                })
            }
            const instance = await middleware.createMiddleware(
                {},
                {
                    tenantId: 'tenant-1',
                    userId: 'user-1',
                    projectId: 'project-1',
                    node: {} as never,
                    tools: new Map(),
                    runtime: {} as never
                }
            )
            await instance.wrapModelCall(
                {
                    runtime: {
                        configurable: { executionId: 'execution-1', sandbox: { backend, workingDirectory: '/runtime' } }
                    },
                    state: {},
                    systemMessage: new SystemMessage('base')
                } as never,
                jest.fn(async () => new AIMessage('ok'))
            )
            const copy = execute.mock.calls
                .map(([command]) => command)
                .find((command) => command instanceof SandboxCopyTreeCommand)
            expect(copy.copyTree.containerPath).toBe('/runtime/skills/managed')
            const read = instance.tools.find((item) => item.name === 'read_skill_file')
            const result = read.invoke(
                {
                    type: 'tool_call',
                    id: 'read-1',
                    name: read.name,
                    args: { path: '/runtime/skills/managed/SKILL.md' }
                },
                { configurable: { executionId: 'execution-1' } }
            )
            if (changesDuringRead) {
                await expect(result).rejects.toMatchObject({ response: { code: 'skill_execution_version_changed' } })
            } else {
                const message = await result
                expect(isToolMessage(message)).toBe(true)
                if (!isToolMessage(message)) throw new Error('Expected native ToolMessage')
                expect(message.content).toBe('current instructions')
                expect(readSkillUsageArtifact(message.artifact)).toBeDefined()
            }
            expect(backend.execute).toHaveBeenCalledTimes(1)
        }
    )

    it('exposes the same scope-bound discovery tools in a Project run', async () => {
        const middleware = new SkillsMiddleware(
            { find: jest.fn().mockResolvedValue([]) } as never,
            { assertCanRun: jest.fn() } as never,
            { ensureInstalledSkillPackage: jest.fn() } as never,
            { findMarketplace: jest.fn() } as never
        )

        const instance = await middleware.createMiddleware(
            { autoDiscovery: { enabled: true } },
            {
                tenantId: 'tenant-1',
                organizationId: 'organization-1',
                userId: 'user-1',
                workspaceId: 'workspace-1',
                projectId: 'project-1',
                node: {} as never,
                tools: new Map(),
                runtime: {
                    createModelClient: jest.fn(),
                    wrapWorkflowNodeExecution: jest.fn()
                }
            }
        )

        expect(instance.tools?.map((tool) => tool.name)).toEqual([
            'read_skill_file',
            'list_skills',
            'search_skill_repository',
            'install_skills'
        ])
    })

    it.each([false, true])(
        'loads configured skills beside Project skills with external delegation=%s',
        async (delegated) => {
            const middleware = new SkillsMiddleware(
                { find: jest.fn().mockResolvedValue([]) } as never,
                { assertCanRun: jest.fn() } as never,
                { ensureInstalledSkillPackage: jest.fn() } as never,
                { findMarketplace: jest.fn() } as never
            )
            const execute = jest.fn().mockResolvedValue(undefined)
            Reflect.set(middleware, 'commandBus', { execute })
            jest.spyOn(
                middleware as unknown as {
                    loadProjectSkillMetadata: (
                        runtimeRoot: string,
                        tenantId: string,
                        projectId: string,
                        allowedSkillIds?: ReadonlySet<string>
                    ) => Promise<unknown[]>
                },
                'loadProjectSkillMetadata'
            ).mockResolvedValue([
                {
                    id: 'xlsx',
                    name: 'xlsx',
                    description: 'Project spreadsheet rules',
                    path: '/workspace/runtime/.xpert/skills/project/xlsx/SKILL.md',
                    packagePath: 'xlsx',
                    runtimePath: 'project/xlsx',
                    workspaceId: 'project:project-1',
                    version: '1',
                    localPath: '/project/project-1/skills/xlsx'
                }
            ])
            jest.spyOn(
                middleware as unknown as {
                    loadSkillMetadata: (
                        runtimeRoot: string,
                        skillIds: string[],
                        workspaceId: string
                    ) => Promise<unknown[]>
                },
                'loadSkillMetadata'
            ).mockResolvedValue([
                {
                    id: 'docx-editor',
                    name: 'docx-editor',
                    description: 'Edit DOCX files',
                    path: '/workspace-root/docx-editor/SKILL.md',
                    packagePath: 'docx-editor',
                    workspaceId: 'workspace-1',
                    version: '1',
                    localPath: '/workspace-root/docx-editor'
                }
            ])
            const instance = await middleware.createMiddleware(
                { skills: ['docx-editor'] },
                {
                    tenantId: 'tenant-1',
                    organizationId: 'organization-1',
                    userId: 'user-1',
                    workspaceId: 'workspace-1',
                    projectId: 'project-1',
                    xpertId: 'xpert-1',
                    node: {} as never,
                    tools: new Map(),
                    runtime: {
                        createModelClient: jest.fn(),
                        wrapWorkflowNodeExecution: jest.fn()
                    }
                }
            )
            let capturedSystemMessage = ''
            const handler = jest.fn(async (request) => {
                capturedSystemMessage = request.systemMessage.content as string
                return new AIMessage('ok')
            })

            await instance.wrapModelCall(
                {
                    runtime: {
                        configurable: {
                            sandbox: {
                                backend: { id: 'sandbox-1', execute: jest.fn() },
                                workingDirectory: '/workspace/runtime'
                            }
                        }
                    },
                    state: delegated
                        ? externalAssistantState(
                              {
                                  selectedSkillIds: ['xpert:parent:coordinator'],
                                  selectedSkillWorkspaceId: 'parent-workspace',
                                  __start__: {
                                      selectedSkillIds: ['xpert:parent:coordinator'],
                                      selectedSkillWorkspaceId: 'parent-workspace'
                                  }
                              } as never,
                              { input: 'Use your configured skills' }
                          )
                        : {},
                    systemMessage: new SystemMessage('base')
                } as never,
                handler
            )

            const copiedPaths = execute.mock.calls.map((call) => Reflect.get(call[0], 'copyTree')?.containerPath)
            expect(copiedPaths).toEqual(
                expect.arrayContaining([
                    '/workspace/runtime/.xpert/skills/project/xlsx',
                    '/workspace/runtime/.xpert/skills/xpert/docx-editor'
                ])
            )
            expect(capturedSystemMessage).toContain('Project spreadsheet rules')
            expect(capturedSystemMessage).toContain('Edit DOCX files')
            expect(capturedSystemMessage).toContain('/workspace/runtime/.xpert/skills/project/xlsx/SKILL.md')
            expect(capturedSystemMessage).toContain('/workspace/runtime/.xpert/skills/xpert/docx-editor/SKILL.md')
            expect(capturedSystemMessage).toContain('prefer a matching Project skill over a general Xpert skill')
            expect(capturedSystemMessage.indexOf('Project spreadsheet rules')).toBeLessThan(
                capturedSystemMessage.indexOf('Edit DOCX files')
            )
        }
    )

    it('honors a source-aware explicit Project-only selection', async () => {
        const middleware = new SkillsMiddleware(
            { find: jest.fn().mockResolvedValue([]) } as never,
            { assertCanRun: jest.fn() } as never,
            { ensureInstalledSkillPackage: jest.fn() } as never,
            { findMarketplace: jest.fn() } as never
        )
        Reflect.set(middleware, 'commandBus', { execute: jest.fn().mockResolvedValue(undefined) })
        const loadProjectSkillMetadata = jest
            .spyOn(
                middleware as unknown as {
                    loadProjectSkillMetadata: (
                        runtimeRoot: string,
                        tenantId: string,
                        projectId: string,
                        allowedSkillIds?: ReadonlySet<string>
                    ) => Promise<unknown[]>
                },
                'loadProjectSkillMetadata'
            )
            .mockResolvedValue([])
        const loadSkillMetadata = jest
            .spyOn(
                middleware as unknown as {
                    loadSkillMetadata: (
                        runtimeRoot: string,
                        skillIds: string[],
                        workspaceId: string
                    ) => Promise<unknown[]>
                },
                'loadSkillMetadata'
            )
            .mockResolvedValue([])
        const instance = await middleware.createMiddleware(
            { skills: ['docx-editor'] },
            {
                tenantId: 'tenant-1',
                organizationId: 'organization-1',
                userId: 'user-1',
                workspaceId: 'workspace-1',
                projectId: 'project-1',
                xpertId: 'xpert-1',
                node: {} as never,
                tools: new Map(),
                runtime: {
                    createModelClient: jest.fn(),
                    wrapWorkflowNodeExecution: jest.fn()
                }
            }
        )

        await instance.wrapModelCall(
            {
                runtime: {
                    configurable: {
                        sandbox: {
                            backend: { id: 'sandbox-1', execute: jest.fn() },
                            workingDirectory: '/workspace/runtime'
                        }
                    }
                },
                state: {
                    selectedSkillIds: [
                        createRuntimeSkillCapabilityId({
                            type: 'project',
                            ownerId: 'project-1',
                            skillId: 'xlsx'
                        })
                    ]
                },
                systemMessage: new SystemMessage('base')
            } as never,
            jest.fn(async () => new AIMessage('ok'))
        )

        expect(Array.from(loadProjectSkillMetadata.mock.calls[0][3] ?? [])).toEqual(['xlsx'])
        expect(loadSkillMetadata).not.toHaveBeenCalled()
    })

    async function prepareFailingProjectSkill(copyError: Error) {
        const middleware = new SkillsMiddleware(
            { find: jest.fn().mockResolvedValue([]) } as never,
            { assertCanRun: jest.fn() } as never,
            { ensureInstalledSkillPackage: jest.fn() } as never,
            { findMarketplace: jest.fn() } as never
        )
        Reflect.set(middleware, 'commandBus', { execute: jest.fn().mockRejectedValue(copyError) })
        jest.spyOn(
            middleware as unknown as {
                loadProjectSkillMetadata: (
                    runtimeRoot: string,
                    tenantId: string,
                    projectId: string
                ) => Promise<unknown[]>
            },
            'loadProjectSkillMetadata'
        ).mockResolvedValue([
            {
                id: 'pdf',
                name: 'pdf',
                description: 'PDF skill',
                path: '/workspace/runtime/.xpert/skills/pdf/SKILL.md',
                packagePath: 'pdf',
                workspaceId: 'project:project-1',
                version: '1',
                localPath: '/project/project-1/skills/pdf'
            }
        ])
        const instance = await middleware.createMiddleware(
            {},
            {
                tenantId: 'tenant-1',
                organizationId: 'organization-1',
                userId: 'user-1',
                workspaceId: 'workspace-1',
                projectId: 'project-1',
                node: {} as never,
                tools: new Map(),
                runtime: {
                    createModelClient: jest.fn(),
                    wrapWorkflowNodeExecution: jest.fn()
                }
            }
        )
        const handler = jest.fn(async (request) => request)

        return {
            handler,
            run: instance.wrapModelCall(
                {
                    runtime: {
                        configurable: {
                            sandbox: {
                                backend: { id: 'sandbox-1', execute: jest.fn() },
                                workingDirectory: '/workspace/runtime'
                            }
                        }
                    },
                    state: {},
                    systemMessage: new SystemMessage('base')
                } as never,
                handler
            )
        }
    }

    it('reports the typed workspace conflict before model execution', async () => {
        const { run, handler } = await prepareFailingProjectSkill(
            new NsjailRunnerRequestError(
                'copy failed: /workspace/private',
                409,
                undefined,
                'workspace_snapshot_unstable'
            )
        )
        await expect(run).rejects.toMatchObject({
            status: 409,
            response: { code: 'application_skill_sync_conflict' },
            message: 'APP_PLATFORM_FAILURE:application_skill_sync_conflict'
        })
        expect(handler).not.toHaveBeenCalled()
    })

    it.each([
        new Error('workspace_snapshot_unstable'),
        new NsjailRunnerRequestError('workspace_snapshot_unstable', 409),
        new NsjailRunnerRequestError('copy failed', 503, undefined, 'workspace_snapshot_unstable')
    ])('keeps other projection errors on the existing failure path', async (failure) => {
        const { run, handler } = await prepareFailingProjectSkill(failure)
        await expect(run).rejects.toThrow()
        await expect(run).rejects.not.toMatchObject({ response: { code: 'application_skill_sync_conflict' } })
        expect(handler).not.toHaveBeenCalled()
    })
})

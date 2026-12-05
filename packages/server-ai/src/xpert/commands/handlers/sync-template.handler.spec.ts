import { BadRequestException } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'

jest.mock('@xpert-ai/server-core', () => ({
    RequestContext: {
        getLanguageCode: jest.fn().mockReturnValue('en')
    },
    normalizePluginName: (value: string) => {
        const lastAt = value.lastIndexOf('@')
        return lastAt > 0 ? value.slice(0, lastAt) : value
    }
}))

jest.mock('../../xpert.service', () => ({
    XpertService: class XpertService {}
}))

jest.mock('../../../xpert-template/xpert-template.service', () => ({
    XpertTemplateService: class XpertTemplateService {}
}))

import { capabilityTemplateId } from '../../../xpert-template/capabilities/template-capability-reference'
import { XpertTemplateService } from '../../../xpert-template/xpert-template.service'
import { XpertService } from '../../xpert.service'
import { XpertImportCommand } from '../import.command'
import { XpertSyncTemplateCommand } from '../sync-template.command'
import { XpertSyncTemplateHandler } from './sync-template.handler'
import { InspectTemplateReadinessCommand } from '../../../plugin-resource/template-installation/template-readiness.command'
import { PluginTemplateSyncDependenciesCommand } from '../../../plugin-resource/commands/sync-template-dependencies.command'

describe('XpertSyncTemplateHandler', () => {
    const buildHandler = (xpert: Record<string, unknown>, templateOverrides: Record<string, unknown> = {}) => {
        const xpertService = {
            findOne: jest.fn().mockResolvedValue(xpert),
            assertCanAuthorById: jest.fn().mockResolvedValue(undefined)
        }
        const xpertTemplateService = {
            getTemplateDetail: jest.fn().mockResolvedValue({
                id: '@xpert-ai/plugin-example:assistant',
                key: '@xpert-ai/plugin-example:assistant',
                name: 'assistant',
                title: 'Example Assistant',
                description: '',
                category: 'Plugin',
                copyright: null,
                export_data: [
                    'team:',
                    '  name: template-name',
                    '  type: agent',
                    '  agent:',
                    '    key: Agent_template',
                    'nodes: []',
                    'connections: []'
                ].join('\n'),
                source: 'plugin',
                pluginName: '@xpert-ai/plugin-example',
                releaseNotes: 'Latest graph',
                ...templateOverrides
            })
        }
        const commandBus = {
            execute: jest.fn().mockImplementation(async (command) =>
                command instanceof InspectTemplateReadinessCommand
                    ? {
                          canInstall: true,
                          dependencies: [{ pluginName: '@xpert-ai/plugin-example', version: '2', components: [] }]
                      }
                    : xpert
            )
        }
        return {
            xpertService,
            xpertTemplateService,
            commandBus,
            handler: new XpertSyncTemplateHandler(
                xpertService as unknown as XpertService,
                xpertTemplateService as unknown as XpertTemplateService,
                commandBus as unknown as CommandBus
            )
        }
    }

    it('preserves a capability variant of a plugin template instead of prepending the plugin namespace', async () => {
        const id = capabilityTemplateId('@xpert-ai/plugin-example:assistant', ['document-analysis'])
        const { handler, xpertTemplateService, commandBus } = buildHandler(
            {
                id: 'xpert-1',
                name: 'My Assistant',
                options: {
                    templateSource: { templateId: id, templateKey: id, pluginName: '@xpert-ai/plugin-example' }
                }
            },
            { id, key: id }
        )
        await handler.execute(new XpertSyncTemplateCommand('xpert-1'))
        expect(xpertTemplateService.getTemplateDetail).toHaveBeenCalledWith(id, 'en')
        const imported = commandBus.execute.mock.calls[1][0] as XpertImportCommand
        expect(imported.options.templateSource.templateId).toBe(id)
    })

    it('keeps the installed prompt language when the UI language changes', async () => {
        const { handler, xpertTemplateService } = buildHandler(
            {
                id: 'xpert-1',
                name: 'My role',
                options: {
                    templateSource: {
                        templateId: '@xpert-ai/plugin-example:assistant',
                        templateKey: 'assistant',
                        locale: 'zh-Hans'
                    }
                }
            },
            { locale: 'zh-Hans', pluginVersion: '0.2.0', contentHash: 'revision-2' }
        )
        const result = await handler.execute(new XpertSyncTemplateCommand('xpert-1'))
        expect(xpertTemplateService.getTemplateDetail).toHaveBeenCalledWith(
            '@xpert-ai/plugin-example:assistant',
            'en',
            { locale: 'zh-Hans' }
        )
        expect(result.templateSource).toMatchObject({
            locale: 'zh-Hans',
            pluginVersion: '0.2.0',
            contentHash: 'revision-2'
        })
    })

    it('resolves a legacy plugin template source and overwrites only the existing draft', async () => {
        const xpert = {
            id: 'xpert-1',
            name: 'My Assistant',
            options: {
                dataXpert: {
                    templateKey: 'assistant',
                    requiredPlugin: '@xpert-ai/plugin-example'
                }
            }
        }
        const { handler, xpertTemplateService, commandBus } = buildHandler(xpert)

        const result = await handler.execute(new XpertSyncTemplateCommand('xpert-1'))

        expect(xpertTemplateService.getTemplateDetail).toHaveBeenCalledWith('@xpert-ai/plugin-example:assistant', 'en')
        const importCommand = commandBus.execute.mock.calls[1][0] as XpertImportCommand
        expect(importCommand).toBeInstanceOf(XpertImportCommand)
        expect(importCommand.draft.team.name).toBe('My Assistant')
        expect(importCommand.options).toEqual(
            expect.objectContaining({
                targetXpertId: 'xpert-1',
                normalizeCopilotModels: true,
                templateSource: expect.objectContaining({
                    templateId: '@xpert-ai/plugin-example:assistant',
                    templateKey: 'assistant',
                    pluginName: '@xpert-ai/plugin-example'
                })
            })
        )
        expect(result).toEqual(
            expect.objectContaining({
                xpertId: 'xpert-1',
                templateTitle: 'Example Assistant',
                releaseNotes: 'Latest graph'
            })
        )
    })

    it('resolves a tracked legacy source whose template id is not namespaced', async () => {
        const xpert = {
            id: 'xpert-1',
            name: 'My Assistant',
            options: {
                templateSource: {
                    templateId: 'assistant',
                    templateKey: 'assistant',
                    pluginName: '@xpert-ai/plugin-example',
                    pluginDisplayName: 'Example plugin'
                }
            }
        }
        const { handler, xpertTemplateService, commandBus } = buildHandler(xpert)

        await handler.execute(new XpertSyncTemplateCommand('xpert-1'))

        expect(xpertTemplateService.getTemplateDetail).toHaveBeenCalledWith('@xpert-ai/plugin-example:assistant', 'en')
        expect(commandBus.execute).toHaveBeenCalledTimes(2)
    })

    it('reconciles declared runtime dependencies after replacing the existing draft', async () => {
        const dependencies = {
            plugins: ['@xpert-ai/plugin-example'],
            skills: [
                {
                    pluginName: '@xpert-ai/plugin-example',
                    componentKey: 'example-skill',
                    targetAgentKey: 'Agent_template'
                }
            ]
        }
        const { handler, commandBus } = buildHandler(
            {
                id: 'xpert-1',
                name: 'My Assistant',
                options: {
                    templateSource: {
                        templateId: '@xpert-ai/plugin-example:assistant',
                        templateKey: 'assistant',
                        pluginName: '@xpert-ai/plugin-example'
                    }
                }
            },
            { dependencies }
        )

        await handler.execute(new XpertSyncTemplateCommand('xpert-1'))

        expect(commandBus.execute).toHaveBeenCalledTimes(3)
        expect(commandBus.execute.mock.calls[1][0]).toBeInstanceOf(XpertImportCommand)
        const dependencyCommand = commandBus.execute.mock.calls[2][0] as PluginTemplateSyncDependenciesCommand
        expect(dependencyCommand).toBeInstanceOf(PluginTemplateSyncDependenciesCommand)
        expect(dependencyCommand).toEqual(
            expect.objectContaining({
                xpertId: 'xpert-1',
                pluginName: '@xpert-ai/plugin-example',
                dependencies
            })
        )
    })

    it('refreshes a portable Agent Plugin without trying to load a Native Plugin', async () => {
        const id = 'agent-plugin/example/assistant'
        const { handler, commandBus } = buildHandler(
            { id: 'xpert-1', name: 'My Assistant', options: { templateSource: { templateId: id } } },
            {
                id,
                key: id,
                pluginName: undefined,
                export_data: JSON.stringify({
                    team: { name: 'template-name', type: 'agent', agent: { key: 'Agent_template' } },
                    nodes: [],
                    connections: [],
                    template: { version: 1, manifest: { version: 1 } }
                }),
                dependencies: { skills: [{ source: { kind: 'agent-plugin' }, componentKey: 'example-skill' }] }
            }
        )

        await handler.execute(new XpertSyncTemplateCommand('xpert-1'))

        expect(commandBus.execute).toHaveBeenCalledTimes(2)
        expect(commandBus.execute.mock.calls[1][0]).toBeInstanceOf(XpertImportCommand)
        expect(commandBus.execute.mock.calls[1][0].draft.template).toBeDefined()
        expect(
            commandBus.execute.mock.calls.some(([command]) => command instanceof PluginTemplateSyncDependenciesCommand)
        ).toBe(false)
    })

    it('preserves organization-installed external Xpert bindings across template synchronization', async () => {
        const externalAssistant = {
            id: 'bom-engineer-id',
            name: 'bom-engineer',
            type: 'agent',
            agent: { key: 'Agent_BomEngineer' }
        }
        const xpert = {
            id: 'xpert-1',
            name: 'My Assistant',
            agent: { key: 'Agent_LifecycleOrchestrator' },
            options: {
                templateSource: {
                    templateId: '@xpert-ai/plugin-example:assistant',
                    templateKey: 'assistant',
                    pluginName: '@xpert-ai/plugin-example'
                }
            },
            graph: {
                nodes: [
                    { key: 'Agent_LifecycleOrchestrator', type: 'agent', position: { x: 0, y: 0 } },
                    {
                        key: externalAssistant.id,
                        type: 'xpert',
                        position: { x: 260, y: 360 },
                        entity: externalAssistant
                    }
                ],
                connections: [
                    {
                        key: 'installed-binding-key',
                        type: 'xpert',
                        from: 'Agent_LifecycleOrchestrator',
                        to: externalAssistant.id,
                        required: true
                    }
                ]
            }
        }
        const templateDsl = [
            'team:',
            '  name: template-name',
            '  type: agent',
            '  agent:',
            '    key: Agent_LifecycleOrchestrator',
            'nodes:',
            '  - key: Agent_LifecycleOrchestrator',
            '    type: agent',
            '    position: { x: 40, y: 20 }',
            '    entity:',
            '      key: Agent_LifecycleOrchestrator',
            'connections: []'
        ].join('\n')
        const { handler, commandBus } = buildHandler(xpert, { export_data: templateDsl })

        await handler.execute(new XpertSyncTemplateCommand('xpert-1'))

        const importCommand = commandBus.execute.mock.calls[1][0] as XpertImportCommand
        expect(importCommand.draft.nodes).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ key: 'Agent_LifecycleOrchestrator', type: 'agent' }),
                expect.objectContaining({ key: externalAssistant.id, type: 'xpert', entity: externalAssistant })
            ])
        )
        expect(importCommand.draft.connections).toContainEqual({
            key: 'installed-binding-key',
            type: 'xpert',
            from: 'Agent_LifecycleOrchestrator',
            to: externalAssistant.id,
            required: true
        })
    })

    it('uses the current draft rather than resurrecting an external binding from the last publication', async () => {
        const xpert = {
            id: 'xpert-1',
            name: 'My Assistant',
            options: {
                templateSource: {
                    templateId: '@xpert-ai/plugin-example:assistant',
                    templateKey: 'assistant',
                    pluginName: '@xpert-ai/plugin-example'
                }
            },
            draft: { team: {}, nodes: [], connections: [] },
            graph: {
                nodes: [
                    {
                        key: 'removed-external-assistant',
                        type: 'xpert',
                        position: { x: 260, y: 360 },
                        entity: { id: 'removed-external-assistant', name: 'removed', type: 'agent' }
                    }
                ],
                connections: [
                    {
                        key: 'old-binding',
                        type: 'xpert',
                        from: 'Agent_template',
                        to: 'removed-external-assistant',
                        required: true
                    }
                ]
            }
        }
        const { handler, commandBus } = buildHandler(xpert)

        await handler.execute(new XpertSyncTemplateCommand('xpert-1'))

        const importCommand = commandBus.execute.mock.calls[1][0] as XpertImportCommand
        expect(importCommand.draft.nodes).toEqual([])
        expect(importCommand.draft.connections).toEqual([])
    })

    it('does not treat plugin prerequisites as portable resources during template sync', async () => {
        const { handler, commandBus } = buildHandler(
            {
                id: 'xpert-1',
                name: 'My Assistant',
                options: {
                    templateSource: {
                        templateId: '@xpert-ai/plugin-example:assistant',
                        templateKey: 'assistant',
                        pluginName: '@xpert-ai/plugin-example'
                    }
                }
            },
            { dependencies: { plugins: ['@xpert-ai/plugin-example'] } }
        )

        await handler.execute(new XpertSyncTemplateCommand('xpert-1'))

        expect(commandBus.execute).toHaveBeenCalledTimes(2)
        expect(commandBus.execute.mock.calls[1][0]).toBeInstanceOf(XpertImportCommand)
    })

    it('enriches an older tracked source from its data-xpert plugin declaration', async () => {
        const xpert = {
            id: 'xpert-1',
            name: 'My Assistant',
            options: {
                templateSource: {
                    templateId: 'assistant',
                    templateKey: 'assistant',
                    pluginDisplayName: '@xpert-ai/plugin-example'
                },
                dataXpert: {
                    templateKey: 'assistant',
                    requiredPlugin: '@xpert-ai/plugin-example'
                }
            }
        }
        const { handler, xpertTemplateService, commandBus } = buildHandler(xpert)

        await handler.execute(new XpertSyncTemplateCommand('xpert-1'))

        expect(xpertTemplateService.getTemplateDetail).toHaveBeenCalledWith('@xpert-ai/plugin-example:assistant', 'en')
        expect(commandBus.execute).toHaveBeenCalledTimes(2)
    })

    it('refreshes installed dependency pins in the draft without changing the publication', async () => {
        const oldLocks = [{ pluginName: '@xpert-ai/plugin-example', version: '1', components: [] }]
        const xpert = {
            id: 'xpert-1',
            name: 'Company Assistant',
            workspaceId: 'workspace-1',
            options: {
                templateSource: { templateId: '@xpert-ai/plugin-example:assistant' },
                templateDependencyLocks: oldLocks
            }
        }
        const { handler, commandBus } = buildHandler(xpert)
        await handler.execute(new XpertSyncTemplateCommand('xpert-1'))
        const inspect = commandBus.execute.mock.calls[0][0] as InspectTemplateReadinessCommand
        expect(inspect).toBeInstanceOf(InspectTemplateReadinessCommand)
        expect(inspect.workspaceId).toBe('workspace-1')
        expect(inspect.installedAssistant).toBe(xpert)
        const imported = commandBus.execute.mock.calls[1][0] as XpertImportCommand
        expect(imported.options.dependencyLocks).toEqual([
            { pluginName: '@xpert-ai/plugin-example', version: '2', components: [] }
        ])
        expect(xpert.options.templateDependencyLocks).toEqual(oldLocks)
    })

    it('rejects unavailable dependencies before changing the draft or resources', async () => {
        const { handler, commandBus } = buildHandler({
            id: 'xpert-1',
            name: 'Company Assistant',
            workspaceId: 'workspace-1',
            options: { templateSource: { templateId: '@xpert-ai/plugin-example:assistant' } }
        })
        commandBus.execute.mockResolvedValueOnce({ canInstall: false, dependencies: [] })
        await expect(handler.execute(new XpertSyncTemplateCommand('xpert-1'))).rejects.toBeInstanceOf(
            BadRequestException
        )
        expect(commandBus.execute).toHaveBeenCalledTimes(1)
        expect(commandBus.execute.mock.calls[0][0]).toBeInstanceOf(InspectTemplateReadinessCommand)
    })

    it('rejects xperts that are not linked to a template', async () => {
        const { handler, xpertTemplateService, commandBus } = buildHandler({
            id: 'xpert-1',
            name: 'Standalone Assistant',
            options: {}
        })

        await expect(handler.execute(new XpertSyncTemplateCommand('xpert-1'))).rejects.toBeInstanceOf(
            BadRequestException
        )
        expect(xpertTemplateService.getTemplateDetail).not.toHaveBeenCalled()
        expect(commandBus.execute).not.toHaveBeenCalled()
    })

    it('requires authoring access before loading a template or updating a draft', async () => {
        const { handler, xpertService, xpertTemplateService, commandBus } = buildHandler({ id: 'denied' })
        xpertService.assertCanAuthorById.mockRejectedValue(new Error('forbidden'))
        await expect(handler.execute(new XpertSyncTemplateCommand('denied'))).rejects.toThrow('forbidden')
        expect(xpertService.findOne).not.toHaveBeenCalled()
        expect(xpertTemplateService.getTemplateDetail).not.toHaveBeenCalled()
        expect(commandBus.execute).not.toHaveBeenCalled()
    })
})

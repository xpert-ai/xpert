import {
    AGENT_WORKBENCH_SLOT,
    ASSISTANT_CITATION_OPEN_EVENT,
    WORKBENCH_FILE_OPEN_COMMAND,
    WORKBENCH_NAVIGATION_OPEN_COMMAND,
    XpertResolvedViewHostContext
} from '@xpert-ai/contracts'
import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import {
    KNOWLEDGE_WORKBENCH_FEATURE,
    KNOWLEDGE_WORKBENCH_REMOTE_ENTRY_KEY,
    KNOWLEDGE_WORKBENCH_TOOL_NAMES,
    KNOWLEDGE_WORKBENCH_VIEW_KEY
} from './constants'
import type { KnowledgeWorkbenchService } from './knowledge-workbench.service'
import {
    getKnowledgeWorkbenchRemoteAssetPath,
    KnowledgeWorkbenchViewProvider,
    readKnowledgeWorkbenchRemoteAssetFile
} from './knowledge-workbench-view.provider'

jest.mock('@xpert-ai/plugin-sdk', () => ({
    ViewExtensionProvider: () => (target: unknown) => target,
    renderRemoteReactIframeHtml: jest.fn(() => '<!doctype html><html><body></body></html>')
}))

jest.mock('./knowledge-workbench.service', () => ({
    getConnectedKnowledgebaseIds: jest.fn(() => ['kb-1'])
}))

describe('KnowledgeWorkbenchViewProvider', () => {
    const context: XpertResolvedViewHostContext = {
        tenantId: 'tenant-1',
        organizationId: 'org-1',
        userId: 'user-1',
        hostType: 'agent',
        hostId: 'agent-1',
        slots: [{ key: AGENT_WORKBENCH_SLOT, mode: 'sections' }],
        hostState: {
            agent: {
                connections: [{ type: 'knowledgebase', id: 'kb-1' }]
            }
        }
    }

    it('declares public visitor denial without inspecting request identity', () => {
        const provider = createProvider()
        expect(provider.supports(context)).toBe(true)
        const [manifest] = provider.getViewManifests(context, AGENT_WORKBENCH_SLOT)
        expect(manifest.access).toEqual({ publicVisitor: 'deny' })
    })

    it('declares a unified workbench remote component manifest', () => {
        const provider = createProvider()
        const [manifest] = provider.getViewManifests(context, AGENT_WORKBENCH_SLOT)

        expect(manifest).toEqual(
            expect.objectContaining({
                key: KNOWLEDGE_WORKBENCH_VIEW_KEY,
                hostType: 'agent',
                slot: AGENT_WORKBENCH_SLOT,
                activation: {
                    requiredFeatures: [KNOWLEDGE_WORKBENCH_FEATURE]
                },
                workbench: expect.objectContaining({
                    openMode: 'auto',
                    menu: expect.objectContaining({
                        enabled: true
                    })
                }),
                view: expect.objectContaining({
                    type: 'remote_component',
                    runtime: 'react',
                    component: {
                        isolation: 'iframe',
                        entry: KNOWLEDGE_WORKBENCH_REMOTE_ENTRY_KEY
                    }
                })
            })
        )
        expect(manifest.clientCommands?.map((command) => command.key)).toEqual(
            expect.arrayContaining([
                'assistant.context.set',
                WORKBENCH_FILE_OPEN_COMMAND,
                WORKBENCH_NAVIGATION_OPEN_COMMAND
            ])
        )
        expect(manifest.clientCommands?.map((command) => command.key)).not.toContain('assistant.chat.send_message')
        expect(manifest.actions?.find((action) => action.key === 'upload_document')?.transport).toBe('file')
    })

    it('subscribes to knowledge workbench tool completion and citation open events', () => {
        const provider = createProvider()
        const [manifest] = provider.getViewManifests(context, AGENT_WORKBENCH_SLOT)

        expect(manifest.hostEvents?.subscriptions).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    event: ASSISTANT_CITATION_OPEN_EVENT,
                    filter: {
                        sources: ['chatkit']
                    },
                    action: {
                        type: 'forward'
                    }
                })
            ])
        )
        expect(manifest.hostEvents?.subscriptions?.[0]).toEqual(
            expect.objectContaining({
                event: 'assistant.tool.completed',
                filter: {
                    sources: ['chatkit'],
                    toolNames: [...KNOWLEDGE_WORKBENCH_TOOL_NAMES]
                },
                action: {
                    type: 'forward',
                    debounceMs: 1000
                }
            })
        )
    })

    it('loads view data through the knowledge workbench service', async () => {
        const service = createService()
        const provider = createProvider(service)

        const result = await provider.getViewData(context, KNOWLEDGE_WORKBENCH_VIEW_KEY, {
            page: 1,
            pageSize: 20,
            parameters: {
                knowledgebaseId: 'kb-1'
            }
        })

        expect(service.getViewData).toHaveBeenCalledWith(
            context,
            expect.objectContaining({
                parameters: {
                    knowledgebaseId: 'kb-1'
                }
            })
        )
        expect(result).toEqual({
            items: [{ id: 'doc-1', name: 'handbook.pdf' }],
            total: 1
        })
    })

    it('returns knowledgebase parameter options from connected host state', async () => {
        const service = createService()
        const provider = createProvider(service)

        const result = await provider.getViewParameterOptions(
            context,
            KNOWLEDGE_WORKBENCH_VIEW_KEY,
            'knowledgebaseId',
            {}
        )

        expect(service.listKnowledgebases).toHaveBeenCalledWith(['kb-1'])
        expect(result.items).toEqual([
            {
                value: 'kb-1',
                label: 'Manufacturing KB',
                description: 'Factory documents'
            }
        ])
    })

    it('uses the server-ai source asset path outside production', () => {
        expect(
            getKnowledgeWorkbenchRemoteAssetPath('app.js', {
                nodeEnv: 'development',
                moduleDir: '/workspace/dist/apps/api',
                cwd: '/workspace'
            })
        ).toBe(
            '/workspace/packages/server-ai/src/knowledgebase/plugins/knowledge-workbench/remote-components/knowledge-workbench/app.js'
        )
    })

    it('uses the workspace source asset when the API module directory is a webpack build output', async () => {
        const tempRoot = await mkdtemp(join(tmpdir(), 'knowledge-workbench-webpack-assets-'))

        try {
            const assetDir = join(
                tempRoot,
                'packages/server-ai/src/knowledgebase/plugins/knowledge-workbench/remote-components/knowledge-workbench'
            )
            await mkdir(assetDir, { recursive: true })
            await writeFile(join(assetDir, 'app.js'), 'window.__knowledge_workbench = true;', 'utf8')

            const options = {
                cwd: tempRoot,
                moduleDir: join(tempRoot, 'dist/apps/api'),
                nodeEnv: 'development'
            }

            expect(getKnowledgeWorkbenchRemoteAssetPath('app.js', options)).toBe(join(assetDir, 'app.js'))
            await expect(readKnowledgeWorkbenchRemoteAssetFile('app.js', options)).resolves.toBe(
                'window.__knowledge_workbench = true;'
            )
        } finally {
            await rm(tempRoot, { recursive: true, force: true })
        }
    })

    it('uses the API build asset path in production', () => {
        expect(
            getKnowledgeWorkbenchRemoteAssetPath('app.js', {
                nodeEnv: 'production',
                moduleDir: '/srv/xpert/dist/apps/api',
                cwd: '/srv/xpert'
            })
        ).toBe('/srv/xpert/dist/apps/api/remote-components/knowledge-workbench/app.js')
    })

    it('reads remote component assets from the production API build path', async () => {
        const tempRoot = await mkdtemp(join(tmpdir(), 'knowledge-workbench-assets-'))

        try {
            const moduleDir = join(tempRoot, 'dist/apps/api')
            const assetDir = join(moduleDir, 'remote-components/knowledge-workbench')
            await mkdir(assetDir, { recursive: true })
            await writeFile(join(assetDir, 'app.js'), 'window.__knowledge_workbench = true;', 'utf8')

            await expect(
                readKnowledgeWorkbenchRemoteAssetFile('app.js', {
                    cwd: tempRoot,
                    moduleDir,
                    nodeEnv: 'production'
                })
            ).resolves.toBe('window.__knowledge_workbench = true;')
        } finally {
            await rm(tempRoot, { recursive: true, force: true })
        }
    })
})

function createProvider(service = createService()) {
    return new KnowledgeWorkbenchViewProvider(service as unknown as KnowledgeWorkbenchService)
}

function createService() {
    return {
        getViewData: jest.fn(async () => ({
            items: [{ id: 'doc-1', name: 'handbook.pdf' }],
            total: 1
        })),
        listKnowledgebases: jest.fn(async () => [
            {
                id: 'kb-1',
                name: 'Manufacturing KB',
                description: 'Factory documents'
            }
        ])
    }
}

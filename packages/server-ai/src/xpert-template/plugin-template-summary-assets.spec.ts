import { LanguagesEnum, TXpertTemplate } from '@xpert-ai/contracts'
import type { LoadedPluginRecord } from '@xpert-ai/server-core'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Repository } from 'typeorm'
import { XpertTemplate } from './xpert-template.entity'
import { XpertTemplateService } from './xpert-template.service'

describe('plugin recommendation assets', () => {
    let root: string
    let plugin: LoadedPluginRecord
    let service: XpertTemplateService
    const id = '@example/editor:desk'
    const avatar = { url: 'data:image/png;base64,aGVsbG8=' }
    const application = (name: string) => ({
        type: 'app' as const,
        name,
        appConfig: {
            scope: 'organization' as const,
            workspace: { mode: 'dedicated' as const, name: 'Editor' },
            assistantTemplateKey: 'desk',
            presentation: { screenshots: ['./cover.png'] }
        }
    })

    beforeEach(() => {
        root = fs.mkdtempSync(join(tmpdir(), 'recommendation-assets-'))
        fs.mkdirSync(join(root, '.xpertai-plugin'))
        fs.writeFileSync(
            join(root, '.xpertai-plugin', 'plugin.json'),
            JSON.stringify({
                name: '@example/editor',
                assets: { screenshots: ['./cover.png'] }
            })
        )
        fs.writeFileSync(join(root, 'cover.png'), Buffer.alloc(256 * 1024))
        plugin = {
            name: '@example/editor',
            packageName: '@example/editor',
            scopeKey: 'global',
            organizationId: '__global__',
            baseDir: root,
            ctx: {},
            instance: {
                meta: {
                    name: '@example/editor',
                    version: '1.0.0',
                    targetAppMeta: {
                        xpert: { marketplace: { contents: [application('editor')] } }
                    }
                },
                templates: [{ key: 'desk', avatar, dslContent: 'team:\n  name: Desk' }]
            }
        }
        service = new XpertTemplateService({} as Repository<XpertTemplate>, [plugin])
        Object.defineProperty(service, 'capabilities', {
            value: { compose: async (template: TXpertTemplate) => template }
        })
    })

    afterEach(() => {
        jest.restoreAllMocks()
        fs.rmSync(root, { recursive: true })
    })

    it('returns summaries and avatars without reading App assets, while details still resolve them', async () => {
        const reads = jest.spyOn(fs, 'readFileSync')
        await expect(service.getPluginSummaries([id], LanguagesEnum.English)).resolves.toEqual([
            expect.objectContaining({ id, name: 'desk' })
        ])
        await expect(service.getCatalogAvatar(id, LanguagesEnum.English)).resolves.toEqual(avatar)
        expect(reads).not.toHaveBeenCalled()

        const detail = await service.getTemplateDetail(id, LanguagesEnum.English)
        expect(detail.application?.config.presentation?.screenshots?.[0]).toMatch(/^data:image\/png;base64,/)
        expect(reads).toHaveBeenCalled()
    })

    it('keeps cards and avatars available when different Apps reference the same template', async () => {
        plugin.instance.meta.targetAppMeta.xpert.marketplace.contents.push(application('second'))
        await expect(service.getPluginSummaries([id], LanguagesEnum.English)).resolves.toEqual([
            expect.objectContaining({ id })
        ])
        await expect(service.getCatalogAvatar(id, LanguagesEnum.English)).resolves.toEqual(avatar)
    })
})

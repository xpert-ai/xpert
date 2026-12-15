import { MODULE_METADATA } from '@nestjs/common/constants'
import { CommandBus, CqrsModule, QueryBus } from '@nestjs/cqrs'
import { Test } from '@nestjs/testing'
import { PluginResourceModule } from '../../plugin-resource/plugin-resource.module'
import { CreateTemplateInstallationCommand } from '../../plugin-resource/commands/index'
import { CreateTemplateInstallationHandler } from '../../plugin-resource/commands/handlers/create-template-installation.handler'
import { GetTemplateInstallationQuery } from '../../plugin-resource/queries/index'
import { GetTemplateInstallationHandler } from '../../plugin-resource/queries/handlers/get-template-installation.handler'
import { TemplateInstallationService } from '../../plugin-resource/template-installation/template-installation.service'
import { XpertModule } from '../xpert.module'
import { CreationCapability } from './creation.capability'
import { CreationMiddleware } from './creation.middleware'
import { CreationService } from './creation.service'
import { AuthoringResources } from './authoring-resources.service'
import { AuthoringTools } from './authoring'
import { ReceiptProvider } from './receipt.provider'

it('keeps creation in Xpert and installation handlers in PluginResource without a reverse import', () => {
    const creation: unknown[] = Reflect.getMetadata(MODULE_METADATA.PROVIDERS, XpertModule)
    const resources: unknown[] = Reflect.getMetadata(MODULE_METADATA.PROVIDERS, PluginResourceModule)
    for (const provider of [
        CreationCapability,
        CreationMiddleware,
        CreationService,
        AuthoringResources,
        AuthoringTools,
        ReceiptProvider
    ]) {
        expect(creation.filter((item) => item === provider)).toHaveLength(1)
        expect(resources).not.toContain(provider)
    }
    for (const provider of [
        TemplateInstallationService,
        CreateTemplateInstallationHandler,
        GetTemplateInstallationHandler
    ]) {
        expect(resources.filter((item) => item === provider)).toHaveLength(1)
        expect(creation).not.toContain(provider)
    }
    expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, XpertModule)).not.toContain(PluginResourceModule)
    expect(Reflect.getMetadata(MODULE_METADATA.EXPORTS, PluginResourceModule)).not.toContain(
        TemplateInstallationService
    )
})

it('dispatches validated installation requests and scoped lookups on the Nest buses', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'receipt' })
    const getForSource = jest.fn().mockResolvedValue({ receipt: { id: 'receipt' } })
    const module = await Test.createTestingModule({
        imports: [CqrsModule.forRoot()],
        providers: [
            CreateTemplateInstallationHandler,
            GetTemplateInstallationHandler,
            { provide: TemplateInstallationService, useValue: { create, getForSource } }
        ]
    }).compile()
    try {
        await module.init()
        const input = {
            workspaceId: '23262498-1352-4198-a6bd-98458ce54b7b',
            templateId: 'template',
            idempotencyKey: 'source.item'
        }
        const commands = module.get(CommandBus)
        await expect(
            commands.execute(new CreateTemplateInstallationCommand({ ...input, workspaceId: 'invalid' }))
        ).rejects.toThrow()
        expect(create).not.toHaveBeenCalled()
        const result = await commands.execute(new CreateTemplateInstallationCommand(input))
        expect(create.mock.calls[0][0]).toEqual({ ...input, publish: false, capabilities: [] })
        await module.get(QueryBus).execute(new GetTemplateInstallationQuery(result.id, 'source.'))
        expect(getForSource).toHaveBeenCalledWith('receipt', 'source.')
        expect(create).toHaveBeenCalledTimes(1)
    } finally {
        await module.close()
    }
})

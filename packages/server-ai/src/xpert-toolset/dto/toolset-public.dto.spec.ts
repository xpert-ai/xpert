import { getEnabledTools, IXpertToolset, XpertToolsetCategoryEnum } from '@xpert-ai/contracts'
import { instanceToPlain } from 'class-transformer'
import { ToolsetPublicDTO } from './toolset-public.dto'

describe('public toolset binding metadata', () => {
    it.each([true, false])('preserves MCP tool selection when disableToolDefault is %s', (disableToolDefault) => {
        const toolset: IXpertToolset = {
            name: 'Docs',
            type: 'http',
            category: XpertToolsetCategoryEnum.MCP,
            options: { disableToolDefault, capabilityBindingKey: 'docs', apiKey: 'private', baseUrl: 'private' },
            tools: [{ name: 'read', disabled: false }, { name: 'edit', disabled: true }, { name: 'inherited' }]
        }
        const result = instanceToPlain(new ToolsetPublicDTO(toolset))
        expect(result.options).toEqual({ capabilityBindingKey: 'docs', disableToolDefault })
        expect(getEnabledTools({ ...toolset, options: result.options })).toEqual(getEnabledTools(toolset))
        expect(JSON.stringify(result)).not.toContain('private')
    })

    it('exposes the portable binding identity without exposing private options or credentials', () => {
        const dto = new ToolsetPublicDTO({
            name: 'Documents',
            options: {
                capabilityBindingKey: 'sample.documents',
                disableToolDefault: true,
                baseUrl: 'private',
                apiKey: 'private'
            },
            credentials: { apiKey: 'private' }
        })
        const result = instanceToPlain(dto)
        expect(result.options).toEqual({ capabilityBindingKey: 'sample.documents' })
        expect(result.credentials).toBeUndefined()
        expect(JSON.stringify(result)).not.toContain('private')
        expect(
            instanceToPlain(new ToolsetPublicDTO({ name: 'Manual', options: { baseUrl: 'private' } })).options
        ).toBeUndefined()
    })
})

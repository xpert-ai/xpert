import { sharedProviderVisibility } from '../provider-access'
import { AiModelTypeEnum, DefaultModelRole, DEFAULT_MODEL_DEFINITIONS, RoleDefaultInput } from '@xpert-ai/contracts'
import { IsNull } from 'typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { CopilotRoleDefaultService } from './role-default.service'

describe('role default resolution', () => {
    const binding = { copilotId: 'c4bb6d2e-9e9c-4cd3-9223-f993de3feb0b', modelType: AiModelTypeEnum.LLM, model: 'chat' }
    const settings = { findBy: jest.fn(), findOneBy: jest.fn(), manager: { transaction: jest.fn(), query: jest.fn() } }
    const connections = { findOne: jest.fn(), find: jest.fn() }
    const queries = { execute: jest.fn() }
    const service = new CopilotRoleDefaultService(settings as never, connections as never, queries as never)
    beforeEach(() => {
        jest.resetAllMocks()
        settings.findBy.mockResolvedValue([])
        settings.manager.query.mockResolvedValue([])
        connections.find.mockResolvedValue([])
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
    })
    afterEach(() => jest.restoreAllMocks())
    it('uses an explicit organization binding independently of legacy connection roles', async () => {
        settings.findBy.mockResolvedValue([{ scopeKey: 'org', role: 'primary', mode: 'fixed', binding }])
        expect(await service.resolve('tenant', 'org', DefaultModelRole.Primary)).toEqual({
            configured: true,
            binding,
            sourceOrganizationId: 'org'
        })
        expect(connections.find).not.toHaveBeenCalled()
    })
    it('does not fall through an explicitly disabled role', async () => {
        settings.findBy.mockResolvedValue([{ scopeKey: 'org', role: 'primary', mode: 'disabled' }])
        expect((await service.resolve('tenant', 'org', DefaultModelRole.Primary)).binding).toBeNull()
        expect(settings.findBy).toHaveBeenCalledTimes(1)
    })
    it('inherits an explicit tenant primary when the organization has no default', async () => {
        settings.findBy.mockResolvedValue([{ scopeKey: 'tenant', role: 'primary', mode: 'fixed', binding }])
        expect(await service.resolve('tenant', 'org', DefaultModelRole.Primary)).toEqual({
            configured: true,
            sourceOrganizationId: null,
            binding
        })
    })

    it('preserves an unmigrated organization default before a tenant override', async () => {
        settings.findBy.mockResolvedValue([
            { scopeKey: 'tenant', role: 'primary', mode: 'fixed', binding: { ...binding, model: 'other' } }
        ])
        connections.find.mockResolvedValue([
            { organizationId: 'org', role: 'primary', id: binding.copilotId, copilotModel: binding }
        ])
        expect(await service.resolve('tenant', 'org', DefaultModelRole.Primary)).toEqual({
            configured: false,
            binding,
            sourceOrganizationId: 'org'
        })
        expect(settings.findBy).toHaveBeenCalledTimes(1)
    })
    it('inherits a tenant binding only when requested or when no local legacy default exists', async () => {
        settings.findBy.mockResolvedValue([
            { scopeKey: 'org', role: 'primary', mode: 'inherit' },
            { scopeKey: 'tenant', role: 'primary', mode: 'fixed', binding }
        ])
        expect(await service.resolve('tenant', 'org', DefaultModelRole.Primary)).toEqual({
            configured: true,
            binding,
            sourceOrganizationId: null
        })
    })
    it('rejects wrong model types and unavailable connections before any write', async () => {
        const wrongType: RoleDefaultInput = { role: DefaultModelRole.Embedding, mode: 'fixed', binding }
        await expect(service.save([wrongType])).rejects.toThrow()
        queries.execute.mockResolvedValue([])
        await expect(service.save([{ role: DefaultModelRole.Primary, mode: 'fixed', binding }])).rejects.toThrow()
        expect(settings.manager.transaction).not.toHaveBeenCalled()
    })
    it.each(DEFAULT_MODEL_DEFINITIONS.filter((item) => item.group === 'types'))(
        'persists the correct type and rejects an LLM for $role',
        async ({ role, modelType }) => {
            const typedBinding = { ...binding, modelType }
            const upsert = jest.fn()
            settings.manager.transaction.mockImplementation((callback) =>
                callback({ getRepository: () => ({ upsert }) })
            )
            jest.spyOn(service, 'list').mockResolvedValue([])
            queries.execute
                .mockResolvedValueOnce([
                    {
                        id: binding.copilotId,
                        modelProvider: { id: 'provider' },
                        providerWithModels: { models: [{ model: binding.model, model_type: modelType }] }
                    }
                ])
                .mockResolvedValueOnce([])
            await service.save([{ role, mode: 'fixed', binding: typedBinding }])
            expect(upsert).toHaveBeenCalledWith(
                expect.objectContaining({ role, binding: { ...typedBinding, options: {} } }),
                ['tenantId', 'scopeKey', 'role']
            )
            await expect(service.save([{ role, mode: 'fixed', binding }])).rejects.toThrow()
        }
    )
    it('inherits speech defaults without probing legacy connection roles', async () => {
        const speech = { ...binding, modelType: AiModelTypeEnum.TTS }
        settings.findBy.mockResolvedValue([
            { scopeKey: 'tenant', role: DefaultModelRole.TextToSpeech, mode: 'fixed', binding: speech }
        ])
        expect(await service.resolve('tenant', 'org', DefaultModelRole.TextToSpeech)).toEqual({
            configured: true,
            binding: speech,
            sourceOrganizationId: null
        })
        expect(connections.find).not.toHaveBeenCalled()
    })
    it('falls back to the tenant legacy binding only when no local assignment exists', async () => {
        connections.find.mockResolvedValue([
            { organizationId: null, role: 'primary', id: binding.copilotId, copilotModel: binding }
        ])
        expect(await service.resolve('tenant', 'org', DefaultModelRole.Primary)).toEqual({
            configured: false,
            binding,
            sourceOrganizationId: null
        })
    })
    it('an explicit inherit ignores a legacy organization default', async () => {
        settings.findBy.mockResolvedValue([{ scopeKey: 'org', role: 'primary', mode: 'inherit' }])
        connections.find.mockResolvedValue([
            { organizationId: null, role: 'primary', id: binding.copilotId, copilotModel: binding }
        ])
        expect((await service.resolve('tenant', 'org', DefaultModelRole.Primary)).sourceOrganizationId).toBeNull()
        expect(connections.find).toHaveBeenCalledTimes(1)
        expect(connections.find.mock.calls[0][0].where).toEqual([
            expect.objectContaining({
                tenantId: 'tenant',
                enabled: true,
                role: 'primary',
                visibility: sharedProviderVisibility(),
                organizationId: IsNull()
            })
        ])
    })
    it('resolves the three LLM roles in a single scoped read and never falls through a disabled binding', async () => {
        settings.findBy.mockResolvedValue([
            { scopeKey: 'org', role: 'primary', mode: 'fixed', binding },
            { scopeKey: 'org', role: 'secondary', mode: 'disabled' },
            { scopeKey: 'tenant', role: 'secondary', mode: 'fixed', binding },
            { scopeKey: 'org', role: 'reasoning', mode: 'inherit' },
            { scopeKey: 'tenant', role: 'reasoning', mode: 'fixed', binding: { ...binding, model: 'think' } }
        ])
        const roles = await service.resolveMany('tenant', 'org', ['primary', 'secondary', 'reasoning', 'primary'])
        expect(roles.size).toBe(3)
        expect(roles.get('primary')).toEqual({ configured: true, binding, sourceOrganizationId: 'org' })
        expect(roles.get('secondary')).toEqual({
            configured: true,
            disabled: true,
            binding: null,
            sourceOrganizationId: 'org'
        })
        expect(roles.get('reasoning')).toEqual({
            configured: true,
            binding: { ...binding, model: 'think' },
            sourceOrganizationId: null
        })
        expect(settings.findBy).toHaveBeenCalledTimes(1)
        expect(settings.findBy).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant' }))
        expect(connections.find).not.toHaveBeenCalled()
    })
    it('reads the latest tenant values per request, including after a switch', async () => {
        settings.findBy
            .mockResolvedValueOnce([{ scopeKey: 'tenant', role: 'primary', mode: 'fixed', binding }])
            .mockResolvedValueOnce([
                { scopeKey: 'tenant', role: 'primary', mode: 'fixed', binding: { ...binding, model: 'next' } }
            ])
        const first = await service.resolveMany('tenant', null, ['primary'])
        const second = await service.resolveMany('tenant', null, ['primary'])
        expect(first.get('primary')?.binding?.model).toBe('chat')
        expect(second.get('primary')?.binding?.model).toBe('next')
        expect(settings.findBy).toHaveBeenCalledTimes(2)
        expect(connections.find).not.toHaveBeenCalled()
    })
    it('rejects a missing tenant instead of reading unscoped assignments', async () => {
        await expect(service.resolveMany('', 'org', ['primary'])).rejects.toThrow()
        expect(settings.findBy).not.toHaveBeenCalled()
        expect(connections.find).not.toHaveBeenCalled()
    })
    it('does not read provider credentials, private connections or other scopes for fallback roles', async () => {
        const empty = await service.resolveMany('tenant', 'org', [])
        expect(empty.size).toBe(0)
        expect(settings.findBy).not.toHaveBeenCalled()
        await service.resolveMany('tenant', 'org', ['primary', 'secondary', 'reasoning'])
        expect(connections.find).toHaveBeenCalledTimes(1)
        const query = connections.find.mock.calls[0][0]
        expect(query.loadEagerRelations).toBe(false)
        expect(query.relations).toEqual({ copilotModel: true })
        expect(query.where).toHaveLength(6)
        for (const where of query.where)
            expect(where).toMatchObject({ tenantId: 'tenant', visibility: sharedProviderVisibility(), enabled: true })
    })
    it('keeps an inherited preview distinct from an active disabled role', async () => {
        settings.findBy.mockResolvedValue([
            { scopeKey: 'org', role: 'primary', mode: 'disabled' },
            { scopeKey: 'tenant', role: 'primary', mode: 'fixed', binding }
        ])
        queries.execute.mockResolvedValue([
            {
                id: binding.copilotId,
                providerWithModels: { models: [{ model: binding.model, model_type: binding.modelType }] }
            }
        ])
        const rows = await service.list()
        expect(rows.find((row) => row.role === 'primary')).toMatchObject({
            mode: 'disabled',
            binding: null,
            inheritedBinding: binding,
            available: false,
            inheritedAvailable: true
        })
    })
    it('reuses a governed catalog for multiple changes of the same model type', async () => {
        const upsert = jest.fn()
        settings.manager.transaction.mockImplementation((callback) => callback({ getRepository: () => ({ upsert }) }))
        jest.spyOn(service, 'list').mockResolvedValue([])
        queries.execute
            .mockResolvedValueOnce([
                {
                    id: binding.copilotId,
                    modelProvider: { id: 'provider' },
                    providerWithModels: { models: [{ model: binding.model, model_type: binding.modelType }] }
                }
            ])
            .mockResolvedValue([])
        await service.save([
            { role: 'primary', mode: 'fixed', binding: { ...binding } },
            { role: 'secondary', mode: 'fixed', binding: { ...binding } }
        ])
        expect(queries.execute).toHaveBeenCalledTimes(3)
        expect(upsert).toHaveBeenCalledTimes(2)
    })
    it('counts published followers without identifiers and blocks an incompatible switch before writing', async () => {
        settings.manager.query.mockResolvedValue([
            { role: 'primary', owner: true, features: '["tool-call"]', total: 2 },
            { role: 'primary', owner: false, total: 3 }
        ])
        expect((await service.impact())[0]).toEqual({ role: 'primary', assistants: 2, agents: 3 })
        expect(settings.manager.query).toHaveBeenCalledWith(expect.any(String), ['tenant', 'org'])
        queries.execute.mockResolvedValue([
            {
                id: binding.copilotId,
                modelProvider: { id: 'p' },
                providerWithModels: { models: [{ model: binding.model, model_type: 'llm', features: [] }] }
            }
        ])
        await expect(service.save([{ role: 'primary', mode: 'fixed', binding }])).rejects.toThrow()
        expect(settings.manager.transaction).not.toHaveBeenCalled()
    })
    it('setup follows the assigned connection without relying on its old role', async () => {
        settings.findOneBy.mockResolvedValue({ mode: 'fixed', binding })
        connections.findOne.mockResolvedValue({ id: binding.copilotId, role: 'embedding', enabled: false })
        expect(await service.setupConnection(DefaultModelRole.Primary)).toMatchObject({
            id: binding.copilotId,
            role: 'embedding',
            copilotModel: binding
        })
        expect(connections.findOne).toHaveBeenCalledWith({
            where: {
                id: binding.copilotId,
                tenantId: 'tenant',
                organizationId: 'org',
                visibility: sharedProviderVisibility()
            }
        })
    })
    it('setup cannot edit a tenant-owned connection through an organization assignment', async () => {
        settings.findOneBy.mockResolvedValue({ mode: 'fixed', binding })
        connections.findOne.mockResolvedValue(null)
        expect(await service.setupConnection(DefaultModelRole.Primary)).toBeNull()
        expect(connections.findOne).toHaveBeenCalledTimes(1)
    })
    it('lists all common types with unconfigured types ready to inherit', async () => {
        const rows = await service.list()
        expect(settings.findBy).toHaveBeenCalledTimes(1)
        expect(connections.find).toHaveBeenCalledTimes(1)
        expect(rows).toHaveLength(DEFAULT_MODEL_DEFINITIONS.length)
        expect(rows.find((row) => row.role === DefaultModelRole.Realtime)).toMatchObject({
            mode: 'inherit',
            binding: null,
            available: false
        })
    })
})

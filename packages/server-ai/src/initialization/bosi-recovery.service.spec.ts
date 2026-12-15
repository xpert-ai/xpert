jest.mock('@xpert-ai/server-core', () => ({ UserOrganizationService: class {} }))
jest.mock('../assistant-binding', () => ({ AssistantBindingService: class {} }))
jest.mock('../assistant-binding/bosi/bosi-bootstrap.service', () => ({ BosiBootstrapService: class {} }))
jest.mock('@xpert-ai/plugin-sdk', () => ({
    RequestContext: {
        currentTenantId: jest.fn(() => 'tenant-1'),
        getOrganizationId: jest.fn(() => 'org-1'),
        currentUserId: jest.fn(() => 'user-1')
    }
}))
import type { UserOrganizationService } from '@xpert-ai/server-core'
import type { AssistantBindingService } from '../assistant-binding'
import type { BosiBootstrapService } from '../assistant-binding/bosi/bosi-bootstrap.service'
import { BosiRecoveryService } from './bosi-recovery.service'

function fixture() {
    const bindings = {
        getBinding: jest.fn().mockResolvedValue(null),
        getAvailableXperts: jest.fn().mockResolvedValue([])
    }
    const bootstrap = {
        setup: jest.fn().mockResolvedValue({
            assistantId: null,
            progress: null,
            setup: { canInstall: true, defaultModelId: 'model-1', models: [{ id: 'model-1' }] }
        }),
        create: jest.fn().mockResolvedValue({ assistantId: 'created' }),
        welcome: jest.fn().mockResolvedValue({ assistantId: 'created' })
    }
    const memberships = { count: jest.fn().mockResolvedValue(1) }
    const service = new BosiRecoveryService(
        bindings as unknown as AssistantBindingService,
        bootstrap as unknown as BosiBootstrapService,
        memberships as unknown as UserOrganizationService
    )
    return { service, bindings, bootstrap, memberships }
}
describe('legacy Bosi recovery', () => {
    it('reuses an existing accessible binding without reinitializing it', async () => {
        const { service, bindings, bootstrap } = fixture()
        bindings.getBinding.mockResolvedValue({ assistantId: 'existing' })
        bindings.getAvailableXperts.mockResolvedValue([{ id: 'existing' }])
        await expect(service.recover()).resolves.toMatchObject({ status: 'ready' })
        expect(bootstrap.create).not.toHaveBeenCalled()
    })
    it('uses the cross-client bootstrap instead of queuing a different installer', async () => {
        const { service, bootstrap } = fixture()
        await service.recover()
        expect(bootstrap.create).toHaveBeenCalledWith({ capabilities: [], modelId: 'model-1' })
        expect(bootstrap.welcome).toHaveBeenCalledTimes(1)
    })
    it('does not replace an inaccessible binding', async () => {
        const { service, bindings, bootstrap } = fixture()
        bindings.getBinding.mockResolvedValue({ assistantId: 'inaccessible' })
        await expect(service.recover()).resolves.toMatchObject({ status: 'binding_inaccessible', canRecover: false })
        expect(bootstrap.create).not.toHaveBeenCalled()
    })
    it('requires current membership before creating anything', async () => {
        const { service, memberships, bootstrap } = fixture()
        memberships.count.mockResolvedValue(0)
        await expect(service.recover()).rejects.toThrow()
        expect(bootstrap.create).not.toHaveBeenCalled()
    })
    it('requires an eligible model', async () => {
        const { service, bootstrap } = fixture()
        bootstrap.setup.mockResolvedValue({ setup: { canInstall: false, models: [] } })
        await expect(service.recover()).resolves.toMatchObject({ code: 'model_required', canRecover: false })
        expect(bootstrap.create).not.toHaveBeenCalled()
    })
    it.each(['welcome_pending', 'welcome_running', 'welcome_failed'])(
        'resumes a published assistant in %s instead of reporting it ready',
        async (phase) => {
            const { service, bindings, bootstrap } = fixture()
            const progress = { phase, capabilities: ['desktop-shell'], modelId: 'saved-model', threadId: 'welcome' }
            bindings.getBinding.mockResolvedValue({ assistantId: 'existing', desktopBootstrap: progress })
            bindings.getAvailableXperts.mockResolvedValue([{ id: 'existing' }])
            bootstrap.setup.mockResolvedValue({ assistantId: 'existing', progress })
            expect((await service.getStatus()).status).toBe(phase === 'welcome_failed' ? 'error' : 'initializing')
            await service.recover()
            expect(bootstrap.create).toHaveBeenCalledWith({ capabilities: ['desktop-shell'], modelId: 'saved-model' })
            expect(bootstrap.welcome).toHaveBeenCalledTimes(1)
        }
    )
})

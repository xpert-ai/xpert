import { AgentPipelineTemplateResources } from '../../../pipeline-templates/template-resources.service'
jest.mock('../../../installations/agent-plugin-installations.service', () => ({
    AgentPluginInstallationsService: class {}
}))
jest.mock('../../../../xpert-project/services/project-access-runtime.service', () => ({
    ProjectAccessRuntimeService: class {}
}))
jest.mock('../../project-subject', () => ({ AgentProjectSubject: class {} }))
jest.mock('../../../packages/agent-plugin-storage-error', () => ({ assertAgentPluginStorage: jest.fn() }))
import { randomUUID } from 'node:crypto'
import { Test, type TestingModule } from '@nestjs/testing'
import { CommandBus, CqrsModule } from '@nestjs/cqrs'
import { AgentPluginInstallationsService } from '../../../installations/agent-plugin-installations.service'
import { assertAgentPluginStorage } from '../../../packages/agent-plugin-storage-error'
import { ProjectAccessRuntimeService } from '../../../../xpert-project/services/project-access-runtime.service'
import { AgentProjectSubject } from '../../project-subject'
import { AgentProjectRuntime } from '../../project-runtime.service'
import { RetainAgentProjectAppCommand } from '../index'
import { CommandHandlers } from './index'

describe('retaining an installed Project application', () => {
    const reference = { bindingId: randomUUID(), version: '1', digest: 'a'.repeat(64), key: 'production' }
    const pkg = { digest: reference.digest, descriptor: { projectApps: [{ declaration: { key: reference.key } }] } }
    const installations = { reference: jest.fn(), retainReference: jest.fn() }
    let module: TestingModule
    let commands: CommandBus

    beforeEach(async () => {
        jest.resetAllMocks()
        installations.reference.mockResolvedValue({ pkg })
        module = await Test.createTestingModule({
            imports: [CqrsModule],
            providers: [
                ...CommandHandlers,
                AgentProjectRuntime,
                { provide: AgentPipelineTemplateResources, useValue: {} },
                { provide: AgentPluginInstallationsService, useValue: installations },
                { provide: ProjectAccessRuntimeService, useValue: {} },
                { provide: AgentProjectSubject, useValue: {} }
            ]
        }).compile()
        await module.init()
        commands = module.get(CommandBus)
    })
    afterEach(() => module?.close())

    const retain = () => commands.execute(new RetainAgentProjectAppCommand(reference))
    it('uses the registered command and existing retention operation after package validation', async () => {
        installations.retainReference.mockImplementation(async () => {
            expect(assertAgentPluginStorage).toHaveBeenCalledWith(pkg)
        })
        await retain()
        expect(installations.retainReference).toHaveBeenCalledWith({
            bindingId: reference.bindingId,
            version: reference.version
        })
    })
    it.each([null, { pkg: { ...pkg, digest: 'b'.repeat(64) } }, { pkg: { ...pkg, descriptor: { projectApps: [] } } }])(
        'does not retain unavailable or substituted application versions',
        async (resolved) => {
            installations.reference.mockResolvedValue(resolved)
            await expect(retain()).rejects.toThrow()
            expect(installations.retainReference).not.toHaveBeenCalled()
        }
    )
    it('does not retain a package whose files fail verification', async () => {
        jest.mocked(assertAgentPluginStorage).mockRejectedValueOnce(new Error('unavailable files'))
        await expect(retain()).rejects.toThrow('unavailable files')
        expect(installations.retainReference).not.toHaveBeenCalled()
    })
    it('preserves a revocation or cleanup race reported by the retention owner', async () => {
        installations.retainReference.mockRejectedValueOnce(new Error('revoked'))
        await expect(retain()).rejects.toThrow('revoked')
    })
})

import type { XpertAppRoleDefinition } from '@xpert-ai/contracts'
import { ListStandaloneAssistantViewGrantsHandler } from './list-standalone-assistant-view-grants.handler'
import { ListStandaloneAssistantViewGrantsQuery } from '../list-standalone-assistant-view-grants.query'
import type { AssistantAppointmentService } from '../../assistant-appointment.service'

const scope = {
    tenantId: 'tenant',
    organizationId: 'organization',
    pluginName: 'example',
    xpertId: 'assistant'
}

const role: XpertAppRoleDefinition = {
    key: 'solo',
    title: { en_US: 'Standalone' },
    requiredFeatures: [],
    access: {
        tools: [],
        views: [],
        landing: undefined
    }
}

function createHandler(
    overrides: Partial<
        Record<'applicationsForScope' | 'list' | 'readyInstallationsForScope' | 'resolvePublishedRoles', jest.Mock>
    >
) {
    const service = {
        applicationsForScope: jest.fn().mockReturnValue([]),
        list: jest.fn().mockResolvedValue([]),
        readyInstallationsForScope: jest.fn().mockResolvedValue([]),
        resolvePublishedRoles: jest.fn().mockResolvedValue(new Map()),
        ...overrides
    } as unknown as AssistantAppointmentService
    return new ListStandaloneAssistantViewGrantsHandler(service)
}

describe('ListStandaloneAssistantViewGrantsHandler', () => {
    it('resolves a standalone grant in the handler instead of forwarding the query', async () => {
        const application = {
            application: {
                appName: 'reports',
                config: { assistantSuite: { standaloneAssistants: [{ key: 'solo' }] } }
            }
        }
        const row = {
            appName: 'reports',
            pluginName: 'example',
            id: 'installation',
            resourceRefs: { 'role:solo': 'assistant' }
        }
        const handler = createHandler({
            applicationsForScope: jest.fn().mockReturnValue([application]),
            readyInstallationsForScope: jest.fn().mockResolvedValue([row]),
            resolvePublishedRoles: jest.fn().mockResolvedValue(new Map([['assistant', [role]]]))
        })
        await expect(handler.execute(new ListStandaloneAssistantViewGrantsQuery(scope))).resolves.toEqual([
            {
                pluginName: 'example',
                appName: 'reports',
                roleKey: 'solo',
                access: role.access,
                xpertId: 'assistant',
                installationId: 'installation'
            }
        ])
    })

    it('does not project a standalone grant when the Assistant already has an active appointment', async () => {
        const list = jest.fn().mockResolvedValue([{ xpertId: 'assistant' }])
        const applicationsForScope = jest.fn().mockReturnValue([{ application: { appName: 'reports' } }])
        const readyInstallationsForScope = jest.fn().mockResolvedValue([])
        const handler = createHandler({ applicationsForScope, list, readyInstallationsForScope })

        await expect(handler.execute(new ListStandaloneAssistantViewGrantsQuery(scope))).resolves.toEqual([])
        expect(readyInstallationsForScope).not.toHaveBeenCalled()
    })
})

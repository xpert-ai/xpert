import type { XpertResolvedViewHostContext } from '@xpert-ai/contracts'
import {
    ListAssistantAppointmentsQuery,
    ListManagedAppRolesQuery,
    type EffectiveAppointment
} from '../../assistant-appointment/queries/index'
import { agentViewGrants } from './agent-view-grants'

const context: XpertResolvedViewHostContext = {
    tenantId: 'tenant',
    organizationId: 'org',
    userId: 'account',
    hostId: 'assistant',
    hostType: 'agent',
    slots: []
}
const page = { pageKey: 'report', projection: 'summary', actions: [{ actionKey: 'open', operations: ['read'] }] }
const view = { viewKey: 'desk__report', pages: [page] }
const term: EffectiveAppointment = {
    pluginName: 'example',
    appName: 'reports',
    roleKey: 'reviewer',
    appointmentId: 'term',
    xpertId: 'assistant',
    installationId: 'app',
    access: {
        landing: { viewKey: view.viewKey, pageKey: 'report' },
        views: [view, { viewKey: 'desk__other', pages: [{ ...page, pageKey: 'other' }] }],
        tools: [{ provider: 'private', toolName: 'private', operations: ['read'], projection: 'hidden' }]
    }
}

function fixture(terms: EffectiveAppointment[] = [term]) {
    const execute = jest
        .fn()
        .mockResolvedValueOnce([{ access: term.access }])
        .mockResolvedValueOnce(terms)
    return { execute }
}

describe('Assistant View grants', () => {
    it('projects an active appointment onto the requested provider and only its declared pages', async () => {
        const bus = fixture()
        const scope = await agentViewGrants(bus, context, 'example', 'desk')
        expect(bus.execute.mock.calls[0][0]).toBeInstanceOf(ListManagedAppRolesQuery)
        expect(bus.execute.mock.calls[1][0]).toBeInstanceOf(ListAssistantAppointmentsQuery)
        expect(scope.get(view.viewKey)).toEqual({
            appName: 'reports',
            roleKey: 'reviewer',
            pages: [page],
            landingPage: 'report'
        })
        expect(scope.get('desk__other')).toEqual({
            appName: 'reports',
            roleKey: 'reviewer',
            pages: term.access.views[1].pages
        })
        expect(scope.has('desk__plain')).toBe(false)
    })
    it('withholds managed Views after removal, ambiguous appointments and unrelated plugins or Assistants', async () => {
        for (const terms of [[], [term, term], [{ ...term, pluginName: 'other' }], [{ ...term, xpertId: 'other' }]]) {
            const scope = await agentViewGrants(fixture(terms), context, 'example', 'desk')
            expect(scope.get(view.viewKey)).toBeNull()
        }
    })
    it('does not query terms for unrelated providers or incomplete host scope', async () => {
        const sibling = fixture()
        expect((await agentViewGrants(sibling, context, 'example', 'other')).size).toBe(0)
        expect(sibling.execute).toHaveBeenCalledTimes(1)
        const missing = fixture()
        expect(
            (await agentViewGrants(missing, { ...context, organizationId: null }, 'example', 'desk')).get(view.viewKey)
        ).toBeNull()
        expect(missing.execute).toHaveBeenCalledTimes(1)
    })
    it('propagates a failed authorization lookup instead of making the View unrestricted', async () => {
        const bus = {
            execute: jest
                .fn()
                .mockResolvedValueOnce([{ access: term.access }])
                .mockRejectedValueOnce(new Error('offline'))
        }
        await expect(agentViewGrants(bus, context, 'example', 'desk')).rejects.toThrow('offline')
    })
})

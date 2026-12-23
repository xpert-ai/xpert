import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { createRuntimeCapability, RequestContext, RuntimeCapabilityProvider } from '@xpert-ai/plugin-sdk'
import { capabilityMethodFor } from './capability-method'
import { RuntimeCapabilityAuthorizer } from './runtime-capability-authorizer'

const key = createRuntimeCapability<{ read(): void }>('platform.example.reports')
const CapabilityMethod = capabilityMethodFor(key)
const actor = { tenantId: 'tenant', organizationId: 'org', userId: 'member', pluginName: 'reports', scopeKey: 'org' }
const read = { type: 'runtime' as const, capability: key.id, operations: ['read'] }
const { XPERT_PROJECT_VIEW, XPERT_PROJECT_EDIT } = AIPermissionsEnum
const required = [XPERT_PROJECT_VIEW, XPERT_PROJECT_EDIT]

@RuntimeCapabilityProvider(key)
class Reports {
    @CapabilityMethod({ access: 'read', permissions: required })
    read() {}
    internal() {}
}

describe('RuntimeCapabilityAuthorizer without an entry adapter', () => {
    afterEach(() => jest.restoreAllMocks())

    function session() {
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(actor.userId)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(actor.tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(actor.organizationId)
        return jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
    }

    it('only binds a matching host declaration and a plugin identity', () => {
        const bind = RuntimeCapabilityAuthorizer.forProvider
        expect(bind(actor, {}, key.id, [read])).toBeUndefined()
        expect(bind(actor, new Reports(), 'platform.elsewhere', [read])).toBeUndefined()
        expect(bind({ ...actor, pluginName: '' }, new Reports(), key.id, [read])).toBeUndefined()
        const policy = bind(actor, new Reports(), key.id, [{ ...read, operations: ['internal'] }])!
        expect([...policy.methods()]).toHaveLength(0)
        expect(() => policy.assertAllowed('internal')).toThrow(expect.objectContaining({ status: 403 }))
    })

    it('distinguishes omission from an explicit empty, unrelated or wrong method grant', () => {
        const user = session()
        for (const grants of [[], [{ ...read, capability: key.id + '.other' }], [{ ...read, operations: ['write'] }]]) {
            const policy = RuntimeCapabilityAuthorizer.forProvider(actor, new Reports(), key.id, grants)!
            expect(() => policy.assertAllowed('read')).toThrow(expect.objectContaining({ status: 403 }))
        }
        expect(user).not.toHaveBeenCalled()
        RuntimeCapabilityAuthorizer.forProvider(actor, new Reports(), key.id, undefined)!.assertAllowed('read')
        expect(user).toHaveBeenCalledWith(XPERT_PROJECT_VIEW)
    })

    it('snapshots requirements and checks every permission against the live identity on each call', () => {
        const user = session()
        const policy = RuntimeCapabilityAuthorizer.forProvider(actor, new Reports(), key.id, [read])!
        const [[, method]] = [...policy.methods()]
        expect(method.permissions).not.toBe(required)
        expect(Object.isFrozen(method.permissions)).toBe(true)
        policy.assertAllowed('read')
        for (const missing of required) {
            user.mockImplementation((permission) => permission !== missing)
            expect(() => policy.assertAllowed('read')).toThrow(expect.objectContaining({ status: 403 }))
        }
        user.mockReturnValue(true)
        jest.mocked(RequestContext.currentUserId).mockReturnValueOnce('someone-else')
        expect(() => policy.assertAllowed('read')).toThrow(expect.objectContaining({ status: 403 }))
        policy.assertAllowed('read')
    })

    it('rejects an accidentally empty permission declaration', () => {
        expect(() => {
            class Invalid {
                @CapabilityMethod({ access: 'read', permissions: [] })
                read() {}
            }
            return Invalid
        }).toThrow('Invalid capability user permissions')
    })
})

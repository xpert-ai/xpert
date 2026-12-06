// Only the host middleware facade enters this scope. Model/tool input cannot supply execution identity.
import { AsyncLocalStorage } from 'node:async_hooks'
import type { RuntimeIdentityScope, SkillEngineeringApi } from '@xpert-ai/plugin-sdk'
const invocation = new AsyncLocalStorage<Readonly<RuntimeIdentityScope>>()
export const currentSkillInvocation = () => invocation.getStore()
export function scopedSkillEngineeringApi(
    api: SkillEngineeringApi,
    resolve: () => RuntimeIdentityScope
): SkillEngineeringApi {
    const run = <T>(work: () => T): T => invocation.run(Object.freeze({ ...resolve() }), work)
    return {
        catalog: (input) => api.catalog(input),
        get: (id) => api.get(id),
        readFile: (input) => api.readFile(input),
        requests: (id, input) => api.requests(id, input),
        triage: (id, input) => run(() => api.triage(id, input)),
        author: (id, input) => run(() => api.author(id, input)),
        submit: (id, input) => run(() => api.submit(id, input)),
        startDelivery: (input) => run(() => api.startDelivery(input)),
        mine: (input) => api.mine(input),
        recentReads: (id) => api.recentReads(id),
        feedback: (input) => api.feedback(input),
        choose: (id, input) => api.choose(id, input),
        verificationExecutions: (id) => api.verificationExecutions(id),
        verify: (id, input) => api.verify(id, input)
    }
}

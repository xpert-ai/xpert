import { ForbiddenException } from '@nestjs/common'
import { requirePluginCallers, ViewOperations } from '@xpert-ai/server-core'
import { CliModelProfilesCapability, type CliModelProfiles } from '@xpert-ai/plugin-sdk'
import { builtinCliModelProfiles } from '@xpert-ai/cli-model-profiles'
import type { CapabilityBinding, CapabilityScope } from '../shared/runtime/capability-binding-registry'
import type { ModelExecutionPolicyService } from './execution-policy'
import { projectCodingTools } from './coding-tool-catalog'

function deny(): never {
    throw new ForbiddenException()
}

function callerTenant(scope: CapabilityScope) {
    scope.check()
    const chain = requirePluginCallers(scope.chain)
    const actor = chain[0]
    if (
        !actor?.tenantId ||
        !actor.userId ||
        chain.length !== 1 ||
        chain !== scope.chain ||
        chain.some(
            (frame) =>
                frame.tenantId !== actor.tenantId ||
                frame.userId !== actor.userId ||
                frame.organizationId !== actor.organizationId
        )
    )
        return deny()
    return actor.tenantId
}

// One binding per Nest container. The model module supplies policy after composition;
// the root registry remains optional and is never replaced by a plugin-facing facade.
export class CodingToolCatalogBinding implements CapabilityBinding {
    readonly namespace = CliModelProfilesCapability.id
    #policies?: Pick<ModelExecutionPolicyService, 'get'>

    connect(policies: Pick<ModelExecutionPolicyService, 'get'>) {
        if (this.#policies && this.#policies !== policies) return deny()
        this.#policies = policies
    }

    readonly bind = (scope: CapabilityScope): CliModelProfiles | undefined => {
        const policies = this.#policies
        if (
            !policies ||
            (scope.permission && !scope.permission.operations.includes('listCatalog')) ||
            scope.id !== this.namespace ||
            scope.chain[0].view?.operation !== ViewOperations.ReadData ||
            scope.chain[0].view.restricted
        )
            return undefined
        callerTenant(scope)
        return {
            get: deny,
            async listCatalog() {
                const policy = await policies.get(callerTenant(scope))
                callerTenant(scope)
                const profiles = scope.parent.get(CliModelProfilesCapability) ?? builtinCliModelProfiles
                const items = projectCodingTools(policy, profiles)
                callerTenant(scope)
                return items
            }
        }
    }
}

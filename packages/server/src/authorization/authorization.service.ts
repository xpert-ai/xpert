import { ForbiddenException, Injectable } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import {
	RESOURCE_POLICY_KIND,
	type ActionKey,
	type AuthorizationInput,
	type AuthorizationDecision,
	type ResourceAccessPolicy
} from './model'
import { PolicySource, scopedRules } from './policy-source'

export class ResourcePolicyRegistry {
	private readonly policies = new Map<string, ResourceAccessPolicy>()

	constructor(reflector: Reflector, policies: ResourceAccessPolicy[]) {
		for (const policy of policies) {
			const kind = reflector.get<string>(RESOURCE_POLICY_KIND, policy.constructor)
			if (!kind?.trim()) throw new Error(`Missing resource kind on ${policy.constructor.name}`)
			if (this.policies.has(kind)) throw new Error(`Duplicate resource policy for ${kind}`)
			this.policies.set(kind, policy)
		}
	}

	resolve(input: AuthorizationInput) {
		return this.policies.get(input.resource.kind)?.resolve(input)
	}
}

@Injectable()
export class AuthorizationService {
	constructor(
		private readonly registry: ResourcePolicyRegistry,
		private readonly source?: PolicySource
	) {}

	async authorize(input: AuthorizationInput): Promise<AuthorizationDecision> {
		const { action, ...target } = input
		return (await this.decide(target, [action])).get(action) ?? { allowed: false }
	}

	async assertAllowed(input: AuthorizationInput) {
		const decision = await this.authorize(input)
		if (!decision.allowed) throw new ForbiddenException()
		return decision
	}

	async evaluateMany({ actions, ...target }: Omit<AuthorizationInput, 'action'> & { actions: readonly ActionKey[] }) {
		const decisions = await this.decide(target, actions)
		return Object.fromEntries(Array.from(decisions, ([action, decision]) => [action, decision.allowed]))
	}

	private async decide(target: Omit<AuthorizationInput, 'action'>, actions: readonly ActionKey[]) {
		const { subject, resource, context } = target
		const result = new Map<ActionKey, AuthorizationDecision>()
		// One lookup per batch. No decision or loaded rule survives the call.
		let loaded: { id: string; rules: Awaited<ReturnType<typeof scopedRules>> } | undefined
		for (const action of new Set(actions)) {
			result.set(action, { allowed: false })
			if (
				!subject?.id ||
				!subject.tenantId ||
				subject.isActive === false ||
				!resource?.kind ||
				!context ||
				!action
			)
				continue
			const grant = await this.registry.resolve({ ...target, action })
			if (!grant?.resourceId || !grant.role) continue
			if (context.http) {
				const required = context.http.endpointPermission
				if (
					!required ||
					!grant.permission ||
					(required !== grant.permission && required !== grant.sharedEndpointPermission)
				)
					continue
			}

			if (this.source) {
				if (!loaded) {
					const scope = Object.freeze({
						tenantId: subject.tenantId,
						organizationId: context.organizationId,
						resourceKind: resource.kind,
						resourceId: grant.resourceId
					})
					const rules = await scopedRules(this.source, scope)
					loaded = { id: scope.resourceId, rules }
				}
				if (!loaded.rules || loaded.id !== grant.resourceId) continue
				const matches = loaded.rules.filter(
					(rule) =>
						rule.action === action &&
						(!rule.role || rule.role === grant.role) &&
						(!rule.subjectId || rule.subjectId === subject.id)
				)
				if (!matches.length || matches.some((rule) => rule.effect === 'deny')) continue
			}
			result.set(action, { ...grant, allowed: true })
		}
		return result
	}
}
